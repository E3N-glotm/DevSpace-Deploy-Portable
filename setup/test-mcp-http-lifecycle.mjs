import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
    McpPeerClosed, watchMcpPeer, awaitMcpAuthorization, acquireMcpAdmission,
    isExpectedMcpPeerClose, maySendMcpResponse, closeUnregisteredMcpTransport,
} from "../vendor/waishnav-devspace/dist/mcp-http-lifecycle.js";

function responseFixture() {
    const request = Object.assign(new EventEmitter(), {aborted:false});
    const response = Object.assign(new EventEmitter(), {
        destroyed:false, headersSent:false, writableEnded:false, writableFinished:false,
    });
    const finish = (status, body) => {
        Object.assign(response, {status, body, headersSent:true, writableEnded:true, writableFinished:true});
        response.emit("finish");
        response.emit("close");
    };
    const disconnect = () => {
        response.destroyed = true;
        response.emit("close");
    };
    return {request,response,finish,disconnect};
}

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve=res; reject=rej; });
    return {promise,resolve,reject};
}

test("authentication success calls the original middleware and releases auth listeners", async () => {
    const {request,response} = responseFixture();
    const peer = watchMcpPeer(request,response);
    let invokes = 0;
    const allowed = await awaitMcpAuthorization(async (req,res,next) => {
        invokes++;
        assert.equal(req,request);
        assert.equal(res,response);
        await Promise.resolve();
        next();
    }, request,response,peer.signal);
    assert.equal(invokes,1);
    assert.equal(allowed,true);
    assert.equal(response.listenerCount("finish"),0);
    assert.equal(response.listenerCount("close"),1);
    peer.dispose();
    assert.equal(response.listenerCount("close"),0);
    assert.equal(request.listenerCount("aborted"),0);
});

test("OAuth denials settle through finish without replacing the SDK response", async () => {
    for (const status of [401,403]) {
        const {request,response,finish} = responseFixture();
        const peer = watchMcpPeer(request,response);
        const body = {error:status === 401 ? "invalid_token" : "insufficient_scope"};
        const allowed = await awaitMcpAuthorization(async () => {
            await Promise.resolve();
            response.challenge="existing SDK challenge";
            finish(status,body); // SDK intentionally does not call next.
        }, request,response,peer.signal);
        assert.equal(allowed,false);
        assert.equal(response.status,status);
        assert.equal(response.body,body);
        assert.equal(response.challenge,"existing SDK challenge");
        assert.equal(peer.signal.aborted,false);
        assert.equal(response.listenerCount("finish"),0);
        peer.dispose();
    }
});

test("peer leaving during OAuth cannot admit a later success callback", async () => {
    const {request,response,disconnect} = responseFixture();
    const peer = watchMcpPeer(request,response);
    const check=deferred();
    let attempted = false;
    const allowed=awaitMcpAuthorization(async (_req,_res,next)=>{
        await check.promise;
        attempted=true;
        next();
    },request,response,peer.signal);
    disconnect();
    assert.equal(await allowed,false);
    check.resolve();
    await Promise.resolve();
    assert.equal(attempted,true);
    assert.equal(response.listenerCount("finish"),0);
    peer.dispose();
});

test("authentication failure on a live connection is not swallowed", async () => {
    const {request,response} = responseFixture();
    const peer = watchMcpPeer(request,response);
    const e=new TypeError("test ordinary server error");
    await assert.rejects(awaitMcpAuthorization(async()=>{
        throw e;
    },request,response,peer.signal),error=>error === e);
    assert.equal(response.listenerCount("finish"),0);
    peer.dispose();
});

test("closed-before-admission never asks governor or worker for a slot", async () => {
    const {request,response,disconnect} = responseFixture();
    disconnect();
    const peer = watchMcpPeer(request,response);
    const noCall = () => assert.fail("already disconnected");
    await assert.rejects(acquireMcpAdmission({acquire:noCall},{ready:noCall},"initialize",peer.signal),McpPeerClosed);
    peer.dispose();
});

test("a queued initializer promptly receives the existing governor abort signal", async () => {
    const {request,response,disconnect} = responseFixture();
    const peer = watchMcpPeer(request,response);
    let queued = 0;
    const governor={acquire(name,signal) {
        assert.equal(name,"initialize");
        assert.equal(signal,peer.signal);
        return new Promise((_resolve,reject) => {
            queued++;
            signal.addEventListener("abort",()=>{
                queued--;
                reject(Error("MCP_REQUEST_CANCELLED_BEFORE_EXECUTION"));
            },{once:true});
        });
    }};
    const busy=acquireMcpAdmission(governor,{ready(){assert.fail("must not reach DB");}},"initialize",peer.signal);
    assert.equal(queued,1);
    disconnect();
    await assert.rejects(busy,McpPeerClosed);
    assert.equal(queued,0);
    peer.dispose();
});

test("peer disconnect during shared SQLite readiness releases only its lease", async () => {
    const first = responseFixture(), second = responseFixture();
    const a = watchMcpPeer(first.request,first.response), b = watchMcpPeer(second.request,second.response);
    const db=deferred();
    const reachedDb=deferred();
    const released = [];
    let waiters = 0;
    const dbReadiness={ready(){
        waiters++;
        if(waiters===2)reachedDb.resolve();
        return db.promise;
    }};
    const governor={async acquire(name){return () => released.push(name);}};
    const p=acquireMcpAdmission(governor,dbReadiness,"initialize",a.signal);
    const q=acquireMcpAdmission(governor,dbReadiness,"read",b.signal);
    await reachedDb.promise;
    first.disconnect();
    await assert.rejects(p,McpPeerClosed);
    assert.deepEqual(released,["initialize"]);
    assert.equal(b.signal.aborted,false);
    db.resolve();
    const releaseRead = await q;
    releaseRead();
    assert.deepEqual(released,["initialize","read"]);
    a.dispose();
    b.dispose();
});

test("async DB error on a connected request keeps its original cause and frees admission", async () => {
    const {request,response} = responseFixture();
    const peer=watchMcpPeer(request,response);
    let released=0;
    const error=Error("MCP_DB_BUSY_BEFORE_EXECUTION");
    await assert.rejects(acquireMcpAdmission({
        async acquire(){return ()=>{released++;};},
    },{async ready(){throw error;}},"initialize",peer.signal),e=>e===error);
    assert.equal(released,1);
    peer.dispose();
});

test("later peer loss does not cancel a successfully admitted operation", async () => {
    const {request,response,disconnect} = responseFixture();
    const peer=watchMcpPeer(request,response);
    let released=0;
    const release=await acquireMcpAdmission({
        async acquire(){return ()=>{released++;};},
    },{async ready(){}},"tool",peer.signal);
    disconnect();
    assert.equal(released,0);
    release();
    peer.dispose();
    assert.equal(released,1);
});

test("incoming abort and outgoing close isolate only transport-shaped errors", async () => {
    const {request,response,finish} = responseFixture();
    const peer = watchMcpPeer(request,response);
    const reset=Object.assign(new Error("reset"),{code:"ECONNRESET"});
    assert.equal(isExpectedMcpPeerClose(reset,request,response,peer.signal),false);
    assert.equal(maySendMcpResponse(response),true);
    request.aborted=true;
    request.emit("aborted");
    assert.equal(isExpectedMcpPeerClose(reset,request,response,peer.signal),true);
    assert.equal(isExpectedMcpPeerClose(TypeError("real fault"),request,response,peer.signal),false);
    response.destroyed=true;
    assert.equal(maySendMcpResponse(response),false);
    // A normally completed response should never be classified as an abort.
    finish(200,{});
    assert.equal(isExpectedMcpPeerClose(reset,request,response,peer.signal),false);
    peer.dispose();
});

test("clean up only unused initialization transports; preserve registered reconnect", async () => {
    let discarded = 0;
    const initializing={sessionId:undefined, async close(){discarded++;}};
    const registered={sessionId:"example-established", async close(){assert.fail("valid replay session");}};
    assert.equal(await closeUnregisteredMcpTransport(initializing),true);
    assert.equal(await closeUnregisteredMcpTransport(registered),false);
    assert.equal(await closeUnregisteredMcpTransport(undefined),false);
    assert.equal(discarded,1);
});

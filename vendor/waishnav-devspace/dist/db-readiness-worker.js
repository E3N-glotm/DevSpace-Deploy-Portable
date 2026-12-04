import {parentPort,workerData} from "node:worker_threads";
import Database from "better-sqlite3";
let db;
parentPort.on("message",({id})=>{
    const started=Date.now();let ok=false;
    try{
        db??=new Database(workerData.file,{fileMustExist:true});
        db.pragma("busy_timeout = 5000");
        db.exec("BEGIN IMMEDIATE");
        db.exec("ROLLBACK");ok=true;
    }catch{try{if(db?.inTransaction)db.exec("ROLLBACK");}catch{}}
    parentPort.postMessage({id,ok,ms:Date.now()-started});
});

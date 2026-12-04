import { randomUUID } from "node:crypto";
import { InvalidRequestError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { openDatabase } from "./db/client.js";
function redirectHostAllowed(redirectUri, allowedHosts) {
    let parsed;
    try {
        parsed = new URL(redirectUri);
    }
    catch {
        return false;
    }
    if (parsed.hash || parsed.username || parsed.password)
        return false;
    if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    if (parsed.protocol !== "https:") {
        const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
        const unsafeSchemes = new Set(["http", "file", "data", "javascript", "vbscript", "ftp"]);
        if (unsafeSchemes.has(scheme) || !scheme.includes(".") || !/^[a-z][a-z0-9+.-]*$/.test(scheme))
            return false;
    }
    // Remote MCP clients are not limited to a fixed vendor list. Dynamic
    // registration is safe to accept for arbitrary HTTPS callback hosts
    // because the owner still has to approve the authorization request and
    // the authorization handler requires an exact registered redirect URI.
    // Keep the parameter for backwards-compatible store construction.
    void allowedHosts;
    return true;
}
// Migration is deliberately limited to the previously authorized owner-local
// Open WebUI callback and the SDK's exact legacy 30-day default. Never extend
// an expired/revoked grant or an arbitrary custom expiration policy.
const LEGACY_SECRET_TTL=30*24*60*60;
function ownerLocalWebUi(client){
    if(client.client_name!=="Open WebUI"||!client.client_secret||
       !["client_secret_post","client_secret_basic"].includes(client.token_endpoint_auth_method)||
       !Array.isArray(client.redirect_uris)||client.redirect_uris.length!==1)return false;
    try{
        const u=new URL(client.redirect_uris[0]);
        return u.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(u.hostname)&&
          u.port==="3000"&&u.pathname==="/oauth/clients/mcp:devspace/callback"&&!u.search&&!u.hash&&!u.username&&!u.password;
    }catch{return false;}
}
export class SqliteOAuthStore {
    database;
    constructor(stateDir) {
        this.database = openDatabase(stateDir);
        this.deleteExpiredTokens(Math.floor(Date.now() / 1000));
        this.migrateLegacyLocalClients();
    }
    migrateLegacyLocalClients(now=Math.floor(Date.now()/1000)){
        const sql=this.database.sqlite;
        const migrate=sql.transaction(()=>{
            const rows=sql.prepare("select client_id,client_json from oauth_clients where exists (select 1 from oauth_refresh_tokens r where r.client_id=oauth_clients.client_id and r.expires_at > ?)").all(now);
            let changed=0;
            const update=sql.prepare("update oauth_clients set client_json=? where client_id=?");
            for(const row of rows){
                let client;try{client=JSON.parse(row.client_json);}catch{continue;}
                if(!ownerLocalWebUi(client)||!Number.isSafeInteger(client.client_id_issued_at)||
                   client.client_secret_expires_at!==client.client_id_issued_at+LEGACY_SECRET_TTL)continue;
                // 0 means the registered credential itself has no scheduled
                // expiry. Access/refresh TTL, rotation, scope and resource
                // checks remain unchanged. No new grant is issued here.
                client.client_secret_expires_at=0;
                update.run(JSON.stringify(client),row.client_id);changed++;
            }
            return changed;
        });
        return migrate.immediate();
    }
    getClient(clientId) {
        const row = this.database.sqlite
            .prepare("select client_json from oauth_clients where client_id = ?")
            .get(clientId);
        return row ? JSON.parse(row.client_json) : undefined;
    }
    registerClient(client, allowedRedirectHosts) {
        if (!client.redirect_uris.every((uri) => redirectHostAllowed(String(uri), allowedRedirectHosts))) {
            throw new InvalidRequestError("Client redirect_uri is not allowed for this DevSpace server");
        }
        const now = Math.floor(Date.now() / 1000);
        const registered = {
            ...client,
            client_id: `devspace-${randomUUID()}`,
            client_id_issued_at: now,
            token_endpoint_auth_method: client.token_endpoint_auth_method ?? "none",
            grant_types: client.grant_types ?? ["authorization_code", "refresh_token"],
            response_types: client.response_types ?? ["code"],
        };
        this.database.sqlite
            .prepare("insert into oauth_clients (client_id, client_json, issued_at) values (?, ?, ?)")
            .run(registered.client_id, JSON.stringify(registered), now);
        return registered;
    }
    saveAccessToken(tokenHash, record) {
        this.database.sqlite
            .prepare(`insert into oauth_access_tokens (token_hash, client_id, scopes_json, expires_at, resource)
         values (?, ?, ?, ?, ?)
         on conflict(token_hash) do update set
           client_id = excluded.client_id,
           scopes_json = excluded.scopes_json,
           expires_at = excluded.expires_at,
           resource = excluded.resource`)
            .run(tokenHash, record.clientId, JSON.stringify(record.scopes), record.expiresAt, record.resource ?? null);
    }
    getAccessToken(tokenHash) {
        const row = this.database.sqlite
            .prepare("select client_id, scopes_json, expires_at, resource from oauth_access_tokens where token_hash = ?")
            .get(tokenHash);
        return row ? rowToAccessTokenRecord(row) : undefined;
    }
    deleteAccessToken(tokenHash) {
        this.database.sqlite.prepare("delete from oauth_access_tokens where token_hash = ?").run(tokenHash);
    }
    saveRefreshToken(tokenHash, record) {
        this.database.sqlite
            .prepare(`insert into oauth_refresh_tokens (token_hash, client_id, scopes_json, expires_at, resource)
         values (?, ?, ?, ?, ?)
         on conflict(token_hash) do update set
           client_id = excluded.client_id,
           scopes_json = excluded.scopes_json,
           expires_at = excluded.expires_at,
           resource = excluded.resource`)
            .run(tokenHash, record.clientId, JSON.stringify(record.scopes), record.expiresAt, record.resource ?? null);
    }
    saveTokenPair(pair, consumedRefreshTokenHash) {
        const save = this.database.sqlite.transaction(() => {
            if (consumedRefreshTokenHash) {
                const result = this.database.sqlite
                    .prepare("delete from oauth_refresh_tokens where token_hash = ?")
                    .run(consumedRefreshTokenHash);
                if (result.changes !== 1)
                    return false;
            }
            this.saveAccessToken(pair.accessTokenHash, pair.accessToken);
            this.saveRefreshToken(pair.refreshTokenHash, pair.refreshToken);
            return true;
        });
        return save.immediate();
    }
    getRefreshToken(tokenHash) {
        const row = this.database.sqlite
            .prepare("select client_id, scopes_json, expires_at, resource from oauth_refresh_tokens where token_hash = ?")
            .get(tokenHash);
        return row ? rowToRefreshTokenRecord(row) : undefined;
    }
    deleteRefreshToken(tokenHash) {
        this.database.sqlite.prepare("delete from oauth_refresh_tokens where token_hash = ?").run(tokenHash);
    }
    close() {
        this.database.close();
    }
    deleteExpiredTokens(nowSeconds) {
        this.database.sqlite.prepare("delete from oauth_access_tokens where expires_at < ?").run(nowSeconds);
        this.database.sqlite.prepare("delete from oauth_refresh_tokens where expires_at < ?").run(nowSeconds);
    }
}
export class SqliteOAuthClientsStore {
    store;
    allowedRedirectHosts;
    constructor(store, allowedRedirectHosts) {
        this.store = store;
        this.allowedRedirectHosts = allowedRedirectHosts;
    }
    getClient(clientId) {
        return this.store.getClient(clientId);
    }
    registerClient(client) {
        return this.store.registerClient(client, this.allowedRedirectHosts);
    }
}
function rowToAccessTokenRecord(row) {
    return {
        clientId: row.client_id,
        scopes: JSON.parse(row.scopes_json),
        expiresAt: row.expires_at,
        resource: row.resource ?? undefined,
    };
}
function rowToRefreshTokenRecord(row) {
    return {
        clientId: row.client_id,
        scopes: JSON.parse(row.scopes_json),
        expiresAt: row.expires_at,
        resource: row.resource ?? undefined,
    };
}

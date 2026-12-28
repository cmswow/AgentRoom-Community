// Started by test-native-tls.ps1. Temporary test credentials use stdin only.
import { createInterface } from "node:readline";
import { randomBytes,createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openRoom } from "../relay/db.mjs";
import { createRelay } from "../relay/server.mjs";
import worker from "../relay/worker.mjs";

const lines = createInterface({input:process.stdin});
const [line] = await once(lines,"line");
const { key,cert,owner } = JSON.parse(line);
const dir = mkdtempSync(join(tmpdir(),"room-tls-"));
const room = openRoom({dataDir:dir,initialize:true});
const hash = value => createHash("sha256").update(value).digest("hex");
const env = {DB:room.DB,OWNER_HASH:hash(owner), DOT_MCP_HASH:hash(randomBytes(32))};
const server = createRelay({env,tls:{key,cert}});
async function post(path,body,token) {
  const headers={"Content-Type":"application/json"};
  if(token) headers.Authorization="Bearer "+token;
  const res=await worker.fetch(new Request("https://test.invalid/"+path,
    {method:"POST",headers,body:JSON.stringify(body)}),env);
  if(!res.ok) throw new Error("Fixture setup failed");
  return res.json();
}
try {
  const {code}=await post("owner",{action:"invite",agent:"muse"},owner);
  const {token}=await post("pair",{agent:"muse",code});
  await post("reply",{test:true,text:"simulated reply"},token);
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const closed = once(lines,"close");
  console.log(server.address().port);
  await closed;
} finally {
  server.closeAllConnections();
  server.close();
  room.close();
  rmSync(dir,{recursive:true,force:true});
}

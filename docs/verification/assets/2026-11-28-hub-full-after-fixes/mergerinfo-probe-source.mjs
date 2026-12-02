import {request} from '/Users/jarod.ai/develop/evowork/evowork/node_modules/@playwright/test/index.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
const spec=JSON.parse(readFileSync('/Users/jarod.ai/develop/evowork/evowork-hub/content/connectors/mergerinfo/connector.json','utf8'));
const result={at:new Date().toISOString(),url:spec.url,ignoreHTTPSErrors:false,protocolProbeOnly:true};
const api=await request.newContext({timeout:30000,ignoreHTTPSErrors:false,extraHTTPHeaders:{Accept:'application/json, text/event-stream'}});
try {const response=await api.post(spec.url,{data:{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'evowork-playwright-probe',version:'1.0.0'}}}});result.status=response.status();result.body=(await response.text()).slice(0,2000);}catch(e){result.error=String(e.message).replace(/Call log:[\s\S]*/,'').slice(0,1000);}finally{await api.dispose();}
writeFileSync('/Users/jarod.ai/develop/evowork/evowork/docs/verification/assets/2026-11-28-hub-full-after-fixes/mergerinfo-preflight.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));

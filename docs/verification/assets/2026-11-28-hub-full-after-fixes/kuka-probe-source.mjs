import { request } from '/Users/jarod.ai/develop/evowork/evowork/node_modules/@playwright/test/index.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root='/Users/jarod.ai/develop/evowork/evowork-hub/content/connectors';
const items=JSON.parse(JSON.parse(readFileSync('/Users/jarod.ai/develop/evowork/evowork/docs/verification/assets/2026-11-28-hub-full-after-fixes/signed-index.json','utf8')).payloadJson).items.filter(x=>x.kind==='connector' && x.id==='kuka-mcp');
function parse(text){try{return JSON.parse(text)}catch{} return text.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>{try{return JSON.parse(x.slice(5).trim())}catch{return null}}).filter(Boolean).at(-1) ?? {unparsed:text.slice(0,500)};}
const results=await Promise.all(items.map(async item=>{
 const spec=JSON.parse(readFileSync(join(root,item.id,'connector.json'),'utf8'));
 const api=await request.newContext({timeout:45_000,ignoreHTTPSErrors:false,extraHTTPHeaders:{Accept:'application/json, text/event-stream'}});
 const result={id:item.id,url:spec.url,transport:spec.transport,steps:[]};
 try{
  const init=await api.post(spec.url,{data:{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'evowork-playwright-probe',version:'1.0.0'}}}});
  const body=parse(await init.text());result.steps.push({method:'initialize',status:init.status(),body});
  if(init.ok() && body.result){
   const session=init.headers()['mcp-session-id'];const headers={...(session?{'mcp-session-id':session}:{}),'mcp-protocol-version':body.result.protocolVersion ?? '2025-03-26'};
   const notified=await api.post(spec.url,{headers,data:{jsonrpc:'2.0',method:'notifications/initialized'}});result.steps.push({method:'notifications/initialized',status:notified.status()});
   const list=await api.post(spec.url,{headers,data:{jsonrpc:'2.0',id:2,method:'tools/list',params:{}}});const tools=parse(await list.text());result.steps.push({method:'tools/list',status:list.status(),body:tools});result.toolCount=tools.result?.tools?.length ?? 0;
   const sample={
    'chinaamc-finance-data':{name:'index_archives',arguments:{index_codes:['000300.SH']}},
    'fenxiang-ai-shopping':{name:'goods_search',arguments:{keyword:'笔记本电脑',size:1}},
    'huize-insurance-product-recommendation':{name:'recommend_company_products',arguments:{question:'只用于公开产品检索测试：请返回一个在售医疗保险的产品名称及保障类别，不涉及任何个人信息，不进行投保。'}},
    'kuka-mcp':{name:'ask_kuka_question',arguments:{question:'请提供一个公开产品样例：库卡工业机器人 KR AGILUS 的主要产品定位和典型应用场景是什么？'}}
   }[item.id];
   if(sample){const called=await api.post(spec.url,{headers,data:{jsonrpc:'2.0',id:3,method:'tools/call',params:sample}});result.steps.push({method:'tools/call',tool:sample.name,status:called.status(),body:parse(await called.text())});}

  }
 }catch(e){result.error=String(e.message).replace(/Call log:[\s\S]*/,'').slice(0,800)}finally{await api.dispose();}
 return result;
}));
writeFileSync('/Users/jarod.ai/develop/evowork/evowork/docs/verification/assets/2026-11-28-hub-full-after-fixes/kuka-product-probe.json',JSON.stringify(results,null,2));
console.log(JSON.stringify(results.map(x=>({id:x.id,steps:x.steps.map(s=>({method:s.method,status:s.status})),toolCount:x.toolCount,isError:x.steps.find(s=>s.method==='tools/call')?.body?.result?.isError,error:x.error})),null,2));

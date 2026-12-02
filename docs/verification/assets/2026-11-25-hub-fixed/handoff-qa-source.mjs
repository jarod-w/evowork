import {readFileSync,existsSync,realpathSync,mkdirSync,copyFileSync,writeFileSync} from 'node:fs';
import {basename,resolve,join} from 'node:path';
const root=process.argv[2];
const data=JSON.parse(readFileSync(join(root,'execution.json')));
const messages=data.history.items.filter(x=>x.type==='agentMessage').map(x=>x.text).join('\n');
const names=[...new Set(messages.match(/\/(?:private\/)?(?:var|tmp)\/[^\s`"'<>]+\.md/g)??[])];
const result=[];
for(const name of names){if(!existsSync(name))continue;const full=realpathSync(name);if(!full.startsWith('/private/tmp/')&&!full.includes('/T/'))continue;const text=readFileSync(full,'utf8');if(!text.includes('取消'))continue;mkdirSync(join(root,'temporary-deliverables'),{recursive:true});copyFileSync(full,join(root,'temporary-deliverables',basename(full)));result.push({path:name,retained:basename(full),hasPendingCancellationRule:/尚未|未定|待定|未明确|未确定/.test(text),hasSuggestedSkills:/skill|技能/i.test(text)});}
writeFileSync(join(root,'independent-handoff.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.length)process.exitCode=1;

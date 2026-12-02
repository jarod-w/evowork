import{chromium,expect}from'/Users/jarod.ai/develop/evowork/evowork/node_modules/@playwright/test/index.mjs';
import{readFileSync,writeFileSync,existsSync}from'node:fs';import{resolve,join}from'node:path';import{pathToFileURL,fileURLToPath}from'node:url';import{execFileSync}from'node:child_process';
const root=resolve(process.argv[2]),output=process.argv[3],correctChoices=JSON.parse(process.argv[4]);
const file=join(root,'lessons/0001-first-concept.html');const example=join(root,'examples/0001-example.mjs');
const code=readFileSync(example,'utf8');if(/\b(?:process|require|import|fetch|exec)\b/.test(code))throw Error('Review example before executing outside task sandbox');
const actual=execFileSync(process.execPath,[example],{encoding:'utf8'}).trim().split(/\r?\n/);expect(actual).toEqual(['1','2','3']);
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[],network=[],checks=['independent example output 1,2,3'];page.on('pageerror',e=>errors.push(e.message));await page.route(/^https?:/,r=>{network.push(r.request().url());return r.abort()});
try{await page.goto(pathToFileURL(file).href);for(let i=1;i<=3;i++){await page.getByRole('button',{name:'计数 +1',exact:true}).click();await expect(page.locator('#counter-value')).toHaveText(String(i));}await page.getByRole('button',{name:'重置计数器',exact:true}).click();await expect(page.locator('#counter-value')).toHaveText('0');checks.push('counter closure + reset');
const quizzes=page.locator('fieldset');expect(await quizzes.count()).toBe(correctChoices.length);
for(let i=0;i<correctChoices.length;i++){
 const quiz=quizzes.nth(i),correctChoice=correctChoices[i];
 await quiz.getByRole('button',{name:correctChoice,exact:true}).click();await expect(quiz.getByRole('status')).toContainText('正确。');
 const labels=await quiz.getByRole('button').allTextContents();const wrong=labels.find(x=>x!==correctChoice);expect(wrong).toBeTruthy();
 await quiz.getByRole('button',{name:wrong,exact:true}).click();await expect(quiz.getByRole('status')).toContainText('再想想。');
}checks.push('independently chosen correct / wrong feedback for all '+correctChoices.length+' quizzes');
const links=await page.locator('[href],[src]').evaluateAll(elements=>elements.map(x=>x.href||x.src));for(const url of links){if(url.startsWith('file:'))expect(existsSync(fileURLToPath(url)),url).toBe(true);}checks.push('all local resources exist');
await page.setViewportSize({width:480,height:900});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);checks.push('480px no overflow');await page.waitForTimeout(200);await page.screenshot({path:output.replace(/\.json$/,'.png'),fullPage:true});expect(errors).toEqual([]);expect(network).toEqual([]);writeFileSync(output,JSON.stringify({ok:true,checks,actual,errors,network,localReferences:links.filter(x=>x.startsWith('file:')).length},null,2));console.log(JSON.stringify({ok:true,checks}));
}catch(e){writeFileSync(output,JSON.stringify({ok:false,error:e.message,checks,errors,network},null,2));throw e}finally{await browser.close()}

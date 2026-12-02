import { chromium,expect } from '/Users/jarod.ai/develop/evowork/evowork/node_modules/@playwright/test/index.mjs';
import {pathToFileURL} from 'node:url';import{writeFileSync}from'node:fs';
const file=process.argv[2],output=process.argv[3];
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[],network=[],checks=[];page.on('pageerror',e=>errors.push(e.message));await page.route(/^https?:/,r=>{network.push(r.request().url());return r.abort()});
try{
await page.goto(pathToFileURL(file).href);
await expect(page.locator('#state')).toHaveText('可预约');await expect(page.getByRole('button',{name:'取消预约',exact:true})).toBeDisabled();checks.push('initial / invalid free action disabled');
await page.getByRole('button',{name:'预约',exact:true}).click();await expect(page.locator('#state')).toHaveText('已预约');await page.getByRole('button',{name:'取消预约',exact:true}).click();await expect(page.locator('#state')).toHaveText('已取消');await expect(page.getByRole('button',{name:'预约',exact:true})).toBeDisabled();checks.push('book → cancel / terminal actions disabled');
await page.getByRole('button',{name:'重置样例',exact:true}).click();await expect(page.locator('#state')).toHaveText('可预约');checks.push('reset');
await page.getByRole('tab',{name:'正常预约与取消',exact:true}).click();await page.getByRole('button',{name:'下一步',exact:true}).click();await expect(page.locator('#state')).toHaveText('已预约');await page.getByRole('button',{name:'下一步',exact:true}).click();await expect(page.locator('#state')).toHaveText('已取消');await expect(page.getByRole('button',{name:'下一步',exact:true})).toBeDisabled();checks.push('guided valid transitions');
await page.getByRole('tab',{name:'先取消未预约',exact:true}).click();await page.getByRole('button',{name:'下一步',exact:true}).click();await expect(page.locator('#state')).toHaveText('可预约');await expect(page.getByRole('status',{name:'操作结果'})).toContainText('不可执行');checks.push('guided invalid action leaves state unchanged');
await page.reload();await expect(page.locator('#state')).toHaveText('可预约');checks.push('no persistence');
await page.setViewportSize({width:480,height:900});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);checks.push('480px no overflow');
expect(errors).toEqual([]);expect(network).toEqual([]);await page.screenshot({path:output.replace(/\.json$/,'.png'),fullPage:true});writeFileSync(output,JSON.stringify({ok:true,checks,errors,network},null,2));console.log(JSON.stringify({ok:true,checks}));
}catch(e){writeFileSync(output,JSON.stringify({ok:false,error:e.message,checks,errors,network},null,2));throw e}finally{await browser.close()}

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const tmp = await mkdtemp(join(tmpdir(), 'assay-language-'));
const demo = spawn(process.execPath, ['--disable-warning=ExperimentalWarning',
  fileURLToPath(new URL('./demo.mjs',import.meta.url)), '--en'], {
  env:{ ...process.env, ASSAY_DEMO_PORT:'0', TMPDIR:tmp, TEMP:tmp, TMP:tmp },
  stdio:['ignore','pipe','inherit'],
});
const exited = once(demo,'exit');
let browser;
try {
  const url = await new Promise((resolve,reject) => {
    const timer = setTimeout(()=>reject(new Error('Demo timed out')),15000);
    let output='';
    demo.stdout.on('data', chunk => {
      output+=chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/\?lang=en#opportunities\/case\/demo-turnos\/idea/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    demo.once('exit',()=>{ clearTimeout(timer); reject(new Error('Demo closed')); });
  });
  browser = await chromium.launch({executablePath:process.env.ASSAY_CHROME});
  for (const width of [1280,390,320]) {
    const page = await browser.newPage({viewport:{width,height:840},reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(7500);
    await page.goto(url);
    const open = page.locator('[data-business]').first();
    await open.waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'),'en');
    assert.match(await page.locator('main').innerText(),/Confirm shift swaps/);
    await open.click();
    const modal = page.locator('.business-dialog');
    assert.match(await modal.innerText(),/Business viability/);
    assert.ok(await modal.locator('.dialog-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await modal.locator('[name="1-customers"]').fill('4');
    assert.match(await modal.locator('[data-total="1"]').innerText(),/-37\.44 USD/);
    await modal.locator('[name="1-customers"]').fill('40');
    await modal.locator('[name="pain-reason"]').fill('Guardar · keep verbatim');
    await modal.locator('button[type=submit]').click();
    await modal.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Español',exact:true}).click();
    await page.waitForURL(u=>u.searchParams.get('lang')==='es'&&u.hash.endsWith('/idea'));
    await open.waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'),'es');
    assert.match(await page.locator('main').innerText(),/Viabilidad comercial/);
    await open.click();
    assert.equal(await modal.locator('[name="pain-reason"]').inputValue(),'Guardar · keep verbatim');
    assert.match(await modal.locator('[data-total="1"]').innerText(),/345,60 USD/);
    await page.keyboard.press('Escape');
    await page.goto(new URL('/#signals',url).href);
    await page.getByText('Problemas detectados',{exact:true}).first().waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'),'es');
    await page.getByRole('button',{name:'English',exact:true}).click();
    await page.waitForURL(u=>u.searchParams.get('lang')==='en');
    await page.getByText('Detected problems',{exact:true}).first().waitFor();
    if(width < 800) await page.locator('[data-cluster-choice]').first().click();
    await page.getByText('Every Friday I spend an hour',{exact:false}).first().waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.locator('.rail-settings').click();
    assert.equal(await page.locator('#settings-title').innerText(),'Settings');
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('English and Spanish · demo, business scenarios, switching, persistence and user content OK');
} finally {
  await browser?.close();
  demo.kill('SIGTERM');
  await exited;
  await rm(tmp,{recursive:true,force:true,maxRetries:5});
}

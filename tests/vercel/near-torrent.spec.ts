import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('NearTorrent loads the browser torrent engine and keeps its layout usable',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/near-torrent');
 await expect(page.getByRole('heading',{name:'Share the swarm.',exact:true})).toBeVisible();
 await expect(page.getByLabel('Magnet link',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Open .torrent',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Seed files',exact:true})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>Boolean((window as any).WebTorrent)),{timeout:30000}).toBe(true);
 await expect(page.getByText('WebRTC ready',{exact:true})).toBeVisible();
 await page.setViewportSize({width:320,height:740});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await mkdir('.data/previews',{recursive:true});await page.screenshot({path:'.data/previews/neartorrent-mobile.png',fullPage:true});
 await page.setViewportSize({width:1440,height:1000});
 await page.getByLabel('Magnet link',{exact:true}).fill('not-a-magnet');
 await page.getByRole('button',{name:'Add torrent',exact:true}).click();
 await expect(page.locator('.nt-form-error')).toContainText('valid BitTorrent magnet link');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:'.data/previews/neartorrent-desktop.png',fullPage:true});
 expect(errors).toEqual([]);
});

test('NearTorrent seeds a file from this tab',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/near-torrent');
 await expect.poll(()=>page.evaluate(()=>Boolean((window as any).WebTorrent)),{timeout:30000}).toBe(true);
 const chooserPromise=page.waitForEvent('filechooser');
 await page.getByRole('button',{name:'Seed files',exact:true}).click();
 await (await chooserPromise).setFiles({name:'near-torrent-check.txt',mimeType:'text/plain',buffer:Buffer.from('NearTorrent seed check')});
 await expect(page.getByRole('heading',{name:'Seed files',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Start seeding',exact:true}).click();
 const card=page.locator('.nt-torrent').first();
 await expect(card).toBeVisible();
 await expect(card.getByRole('heading',{name:'near-torrent-check.txt',exact:true})).toBeVisible();
 await expect(card.getByText('Sharing from this tab',{exact:true})).toBeVisible();
 await expect(card.locator('.nt-status')).toHaveText(/Seeding|Waiting for peers/);
 await expect(card.getByRole('button',{name:'Copy magnet link',exact:true})).toBeVisible();
 expect(errors).toEqual([]);
});

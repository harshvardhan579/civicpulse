import { chromium } from '@playwright/test'
const L='http://localhost:5173', OUT='/Users/hvsingh/projects/civicpulse/artifacts/ui-phase3'
const cid = await (await fetch('http://localhost:8000/api/v1/campaigns?limit=5')).json().then(d=>d.items.find(c=>c.segment_count>0)?.id || d.items[0].id)
const b=await chromium.launch(); const M={}
for (const [vl,w,h] of [['1440x900',1440,900],['1024x768',1024,768],['768x1024',768,1024],['390x844',390,844],['360x800',360,800]]) {
  const c=await b.newContext({viewport:{width:w,height:h}}); const p=await c.newPage()
  const errs=[]; p.on('console',m=>{if(m.type()==='error')errs.push(m.text())}); p.on('pageerror',e=>errs.push(String(e)))
  await p.goto(`${L}/campaigns/${cid}`,{waitUntil:'networkidle',timeout:45000}); await p.waitForTimeout(1200)
  await p.screenshot({path:`${OUT}/campaign-detail--${vl}.png`})
  const m=await p.evaluate(()=>{
    const de=document.documentElement
    const h1=document.querySelector('h1')
    const clipped=[...document.querySelectorAll('h1,h2,h3,p,li,dd,dt')].filter(e=>e.scrollWidth>e.clientWidth+1).length
    const headerBottom = document.querySelector('h1')?.closest('div')?.parentElement?.getBoundingClientRect().bottom
    return { overflowX:de.scrollWidth-de.clientWidth, clipped,
             h1Wraps: h1?h1.getBoundingClientRect().height>40:null,
             headerHeight: headerBottom?Math.round(headerBottom):null,
             segHeadings: document.querySelectorAll('h3').length }
  })
  M[vl]={...m, consoleErrors:errs.length}
  await c.close()
}
console.log(JSON.stringify(M,null,1))
await b.close()

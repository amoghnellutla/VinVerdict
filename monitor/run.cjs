// Night Drive: anonymous checks of four public VinVerdict pages. Nothing is signed in, posted or recorded
// beyond each step's observed/unconfirmed state. Selectors follow the real UI in src/app and src/components:
//  - home:     the "Or paste it yourself" box and the "Paste & check" button (components/analyzer/Analyzer.tsx)
//  - quote:    "No paper yet? Try it with an example" fills the made-up RAV4 buyer's order ($21,998) into the
//              "The dealer's numbers" box; parsed in the browser, no server call (components/analyzer/DealSheet.tsx)
//  - guide:    the "Find a car" search (a GET form) lists Toyota Camry (app/cars/page.tsx)
//  - accuracy: a visible "held-out ads" row (app/accuracy/page.tsx; the phone list and the table swap at 640 px)
const fs=require('node:fs')
const ORIGIN='https://vinverdict.vercel.app'
const list=[
 ['home','Listing input','/'],
 ['quote','Dealer example','/deal'],
 ['guide','Car guide','/cars'],
 ['accuracy','Evaluation','/accuracy']
]
// Same-origin GET/HEAD only: no form posts, Server Actions, analytics beacons or third-party scripts.
const allowed=req=>{const url=new URL(req.url());return url.origin===ORIGIN&&['GET','HEAD'].includes(req.method())}
async function probe(browser,[id,label,path]){
 let page,state='unconfirmed',stage='open'
 try{
 page=await browser.newPage({permissions:[],serviceWorkers:'block'})
 page.setDefaultTimeout(12000)
 await page.route('**/*',route=>allowed(route.request())?route.continue():route.abort())
 const response=await page.goto(ORIGIN+path,{waitUntil:'domcontentloaded',timeout:22000})
 stage='response'
 if(!response?.ok()||new URL(page.url()).pathname!==path)throw Error()
 if(id==='home'){
 stage='listing box'
 const box=page.getByLabel(/paste it yourself/i).filter({visible:true}).first()
 await box.waitFor()
 if(!await box.isEditable())throw Error()
 stage='paste button'
 await page.getByRole('button',{name:/paste\s*&\s*check/i}).filter({visible:true}).first().waitFor()
 }
 if(id==='quote'){
 stage='example button'
 const btn=page.getByRole('button',{name:/try it with an example/i}).first()
 await btn.waitFor()
 // By role and exact name: the whole section is also labelled "Check the dealer's numbers".
 const box=page.getByRole('textbox',{name:/^the dealer.s numbers$/i}).first()
 await box.waitFor({state:'attached'})
 // The button works once React has hydrated; until then a click does nothing, so try a few times.
 stage='example text'
 let filled=false
 for(let i=0;i<5&&!filled;i++){
 await page.waitForTimeout(800)
 await btn.click()
 filled=await box.inputValue().then(v=>/RAV4/i.test(v)&&/21,?998/.test(v)).catch(()=>false)
 }
 if(!filled)throw Error()
 }
 if(id==='guide'){
 stage='search field'
 const field=page.getByRole('searchbox',{name:/find a car/i}).first()
 await field.fill('Camry')
 stage='search result'
 await Promise.all([page.waitForURL(/[?&]q=Camry/),field.press('Enter')])
 await page.getByRole('link',{name:/toyota camry/i}).filter({visible:true}).first().waitFor()
 }
 if(id==='accuracy'){
 stage='held-out row'
 await page.getByText(/held.out ads/i).filter({visible:true}).first().waitFor()
 }
 state='observed';stage='done'
 }catch{state='unconfirmed'}finally{await page?.close().catch(()=>{})}
 return {row:{id,label,path,state},stage}
}
function publish(rows,dir,stages={}){
 const at=new Date().toISOString(),ok=rows.filter(x=>x.state==='observed').length
 fs.mkdirSync(dir,{recursive:true})
 fs.writeFileSync(dir+'/daily.svg',require('./daily.cjs')(new Date(at)))
 fs.writeFileSync(dir+'/status.json',JSON.stringify({at,rows}))
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="900" height="114" viewBox="0 0 900 114"><title>VinVerdict website checks: '+ok+' of 4 observed at '+at.slice(0,16).replace('T',' ')+' UTC</title><rect width="900" height="114" rx="10" fill="#191831"/><g font-family="DejaVu Sans, sans-serif" fill="#f9edde"><text x="22" y="34" font-size="19" font-weight="bold">VinVerdict   /   '+ok+' of 4 website checks observed</text><text x="874" y="34" text-anchor="end" fill="#c6bddb" font-size="16">'+at.slice(0,16).replace('T',' ')+' UTC</text>'+rows.map((r,i)=>'<rect x="'+(22+218*i)+'" y="65" width="12" height="12" fill="'+(r.state==='observed'?'#7ce3c1':'#ffac7e')+'"/><text x="'+(41+218*i)+'" y="78" font-size="17">'+r.label+' '+(r.state==='observed'?'✓':'?')+'</text>').join('')+'</g></svg>'
 fs.writeFileSync(dir+'/status.svg',svg)
 const lines=rows.map(r=>'- ['+r.label+']('+ORIGIN+r.path+') · '+r.state+(r.state==='observed'||!stages[r.id]?'':' (stopped at: '+stages[r.id]+')'))
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## Night Drive · '+at+'\n\n'+lines.join('\n')+'\n\nAn unconfirmed check can be a changed selector, blocked request or site problem.\n')
 return lines
}
// The monitor itself couldn't run (no browser, install failed). The page still deploys, but no status.json is
// written, so it shows "No reading"; status.svg says there's no current reading. Nothing is marked observed or
// unconfirmed, because nothing was checked. A report already written by this run is never replaced.
function noReading(dir){
 fs.mkdirSync(dir,{recursive:true})
 if(fs.existsSync(dir+'/status.json'))return false
 const at=new Date().toISOString(),when=at.slice(0,16).replace('T',' ')+' UTC'
 fs.writeFileSync(dir+'/daily.svg',require('./daily.cjs')(new Date(at)))
 fs.writeFileSync(dir+'/status.svg','<svg xmlns="http://www.w3.org/2000/svg" width="900" height="114" viewBox="0 0 900 114"><title>VinVerdict website checks: no current reading</title><rect width="900" height="114" rx="10" fill="#191831"/><g font-family="DejaVu Sans, sans-serif" fill="#f9edde"><text x="22" y="34" font-size="19" font-weight="bold">VinVerdict   /   no current reading</text><text x="874" y="34" text-anchor="end" fill="#c6bddb" font-size="16">attempted '+when+'</text><text x="22" y="78" font-size="17" fill="#ffac7e">The website check couldn’t run. This says nothing about the site itself.</text></g></svg>')
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## Night Drive · '+at+'\n\nThe monitor couldn’t run, so no status was published. The page shows No reading.\n')
 return true
}
module.exports={list,publish,allowed,noReading}
if(require.main===module)(async()=>{
 const browser=await require('playwright').chromium.launch()
 try{
 const rows=[],stages={}
 for(const check of list){const r=await probe(browser,check);rows.push(r.row);stages[r.row.id]=r.stage}
 const lines=publish(rows,process.env.NIGHT_DRIVE_OUT||'_site',stages)
 if(!process.env.GITHUB_STEP_SUMMARY)console.log(lines.join('\n'))
 }finally{await browser.close()}
})().catch(()=>{noReading(process.env.NIGHT_DRIVE_OUT||'_site');console.error('Monitor failed. No new report.');process.exitCode=1})

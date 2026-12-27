const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm')
const {publish,list}=require('./run.cjs')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'night-'))
const rows=list.map(([id,label,path],i)=>({id,label,path,state:i===2?'unconfirmed':'observed'}))
delete process.env.GITHUB_STEP_SUMMARY
publish(rows,dir)
const record=JSON.parse(fs.readFileSync(dir+'/status.json'))
assert.match(fs.readFileSync(dir+'/status.svg','utf8'),/3 of 4/)
const code=fs.readFileSync(path.join(__dirname,'../showcase/index.html'),'utf8').split('<script>')[1].split('</script>')[0].replace('offline=false','offline=true')
function element(){return {children:[],focus(){},append(c){this.children.push(c)},replaceChildren(){this.children=[]},setAttribute(){},dataset:{},showModal(){this.open=true},play(){return Promise.resolve()},close(){this.open=false}}}
const dom={},document={querySelector:s=>dom[s]??=element(),querySelectorAll:()=>[],createElement:element}
const context=vm.createContext({document,matchMedia:()=>({matches:true})})
vm.runInContext(code,context)
const states=()=>dom['#states'].children.map(x=>x.children[0].textContent)
assert.equal(states()[0],'No reading')
context.record=record
vm.runInContext('draw(record)',context)
assert.equal(states()[0],'✓ Observed')
assert.equal(states()[2],'? Unconfirmed')
vm.runInContext('draw(record, Date.parse(record.at)+5400001)',context)
assert.equal(states()[0],'Stale')
vm.runInContext('draw({at:record.at,rows:[]})',context)
assert.equal(states()[0],'No reading')
for(const [mode,price] of [['mandatory','$22,284'],['optional','$20,789'],['unknown','At least $20,789']]){
 vm.runInContext("price('"+mode+"')",context)
 assert.equal(dom['#total'].textContent,price)
}
vm.runInContext('play(1)',context)
assert.equal(dom.video.src,'media/case-1.mp4')
dom['#next'].onclick()
assert.equal(dom.video.src,'media/case-2.mp4')
fs.rmSync(dir,{recursive:true})
console.log('Passed report generation, missing, observed, unconfirmed, stale, malformed, price and media control checks with test doubles.')
const run=s=>vm.runInContext(s,context)
for(let i=0;i<3;i++){run('answer(pick()[4]);answer(pick()[4])');assert.equal(run('points'),i+1);if(i<2)dom['#advance'].onclick()}
assert.equal(dom['#ticket'].hidden,false)
dom['#advance'].onclick()
assert.equal(run('points'),0)
for(const [fee,expect] of [[599,'Car A costs $1'],[600,'Both cost'],[601,'Car B costs $1'],[895,'Car B costs $295']]){
 dom['#fee'].value=fee;run('compare()');assert.ok(dom['#decision'].textContent.startsWith(expect))
}
assert.equal(run('readCommits([{sha:"wrong"}]).length'),0)
assert.equal(run('readCommits([{sha:"a".repeat(40),commit:{message:"First\\nSecond",committer:{date:"2026-01-01"}}}])[0].title'),'First')
for(let i=0;i<7;i++){
 const c=require('./daily.cjs')(new Date(i*86400000))
 assert.ok(c.includes(require('./cases.json')[i][0]))
 assert.ok(!c.includes('y="216"'))
}
// The README card (cases.json) and the page (embedded array) must ask the same questions.
assert.equal(JSON.stringify(run('cases')),JSON.stringify(require('./cases.json')))
for(const c of require('./cases.json')){
 assert.equal(c.length,7);assert.ok(c[4]===0||c[4]===1)
 assert.match(c[6],/^(Written example|Real ad)/)
}
for(let i=0;i<7;i++)assert.ok(require('./daily.cjs')(new Date(i*86400000)).includes(require('./cases.json')[i][6].replaceAll('&','&amp;')))
// Three different cases each day.
for(let s=0;s<7;s++)assert.equal(new Set([0,1,2].map(k=>(s+k*3)%7)).size,3)
// Links the page makes leave with no opener or referrer.
vm.runInContext('draw(record)',context)
assert.ok(dom['#states'].children.every(a=>a.rel==='noopener noreferrer'))
// A failed fetch never shows a step as observed.
vm.runInContext('draw(null,Date.now(),true)',context)
assert.ok(states().every(x=>x==='No reading'))
console.log('Passed challenge, replay, fee boundaries, feed parsing, seven rotating cards, case sync, link rel and failed-fetch checks.')
// The production monitor allows only same-origin GET/HEAD requests.
const {allowed}=require('./run.cjs'),req=(url,method)=>({url:()=>url,method:()=>method})
assert.equal(allowed(req('https://vinverdict.vercel.app/deal','GET')),true)
assert.equal(allowed(req('https://vinverdict.vercel.app/','POST')),false)
assert.equal(allowed(req('https://challenges.cloudflare.com/turnstile/v0/api.js','GET')),false)
assert.equal(allowed(req('https://vinverdict.vercel.app.example.com/','GET')),false)
console.log('Passed monitor request filter: same-origin GET/HEAD only.')
// When the monitor can't run at all: the page still deploys with a card and a "no reading" badge, but no status.json,
// so nothing is shown as observed. A report this run already wrote is never replaced.
{
 const {noReading}=require('./run.cjs')
 const empty=fs.mkdtempSync(path.join(os.tmpdir(),'night-none-'))
 assert.equal(noReading(empty),true)
 assert.equal(fs.existsSync(empty+'/status.json'),false)
 assert.match(fs.readFileSync(empty+'/status.svg','utf8'),/no current reading/)
 assert.doesNotMatch(fs.readFileSync(empty+'/status.svg','utf8'),/observed|✓/)
 assert.ok(fs.readFileSync(empty+'/daily.svg','utf8').startsWith('<svg'))
 const done=fs.mkdtempSync(path.join(os.tmpdir(),'night-done-'))
 publish(rows,done)
 const before=fs.readFileSync(done+'/status.svg','utf8')
 assert.equal(noReading(done),false)
 assert.equal(fs.readFileSync(done+'/status.svg','utf8'),before)
 fs.rmSync(empty,{recursive:true});fs.rmSync(done,{recursive:true})
 console.log('Passed the no-reading fallback: no status.json, no observed marks, an earlier report kept.')
}
// R20: page readiness alone never counts. A stand-in browser (a test double of the few Playwright calls probe() makes)
// serves a /deal page whose example button fills the box; the check's answer shows only when the check works.
{
 const {probe,QUOTE_ANSWER}=require('./run.cjs')
 const quote=list.find(([id])=>id==='quote')
 // elements: {role,name,text,value,visible,onClick}; a locator matches by role+name, or by exact visible text.
 function fakeBrowser(build){
  const asked=[]
  return {asked,newPage:async()=>{
   const els=build(),page={}
   const loc=(match)=>{const l={
    filter:({visible})=>loc(e=>match(e)&&(!visible||e.visible!==false)),
    first:()=>l,
    waitFor:async()=>{if(!els.some(match))throw Error('timeout')},
    click:async()=>{const e=els.find(match);if(!e)throw Error('timeout');e.onClick?.(els)},
    inputValue:async()=>{const e=els.find(match);if(!e)throw Error('timeout');return e.value??''},
    isEditable:async()=>true,fill:async()=>{},press:async()=>{}}
    return l}
   Object.assign(page,{
    setDefaultTimeout(){},route:async()=>{},waitForTimeout:async()=>{},close:async()=>{},
    goto:async(url)=>{asked.push(url);page.at=new URL(url).pathname;return {ok:()=>true}},
    url:()=>'http://127.0.0.1'+page.at,
    getByRole:(role,{name})=>loc(e=>e.role===role&&name.test(e.name??'')),
    getByLabel:(name)=>loc(e=>name.test(e.name??'')),
    getByText:(text,o={})=>loc(e=>typeof e.text==='string'&&(o.exact?e.text===text:(text instanceof RegExp?text.test(e.text):e.text.includes(text))))})
   return page
  }}
 }
 // The example button fills the box; `answer` is what the page's check then shows (null: the check broke).
 const dealPage=answer=>()=>[
  {role:'heading',name:'Check the dealer’s numbers'},
  {role:'textbox',name:'The dealer’s numbers',value:''},
  {role:'button',name:'No paper yet? Try it with an example',onClick:els=>{
   els.find(e=>e.role==='textbox').value='Example Motors - Buyer’s Order\n2021 Toyota RAV4 XLE\nVehicle Price $21,998.00'
   if(answer!==null)els.push({role:'paragraph',text:answer})
  }}]
 const run=async(answer)=>{const b=fakeBrowser(dealPage(answer));const r=await probe(b,quote,'http://127.0.0.1:9');return {...r,asked:b.asked}}
 ;(async()=>{
  const healthy=await run(QUOTE_ANSWER)
  assert.equal(healthy.row.state,'observed')
  assert.deepEqual(healthy.asked,['http://127.0.0.1:9/deal'])
  // Negative controls: a healthy page and a filled box, but the check gave no answer, an error or a different one.
  for(const answer of [null,'No lines read','Up to $0 you can ask them to take off the price',QUOTE_ANSWER+' (old)']){
   const broken=await run(answer)
   assert.equal(broken.row.state,'unconfirmed',String(answer))
   assert.equal(broken.stage,'example answer',String(answer))
  }
  // Nothing filled at all stops one stage earlier.
  const empty=await probe(fakeBrowser(()=>[{role:'textbox',name:'The dealer’s numbers',value:''},{role:'button',name:'Try it with an example'}]),quote,'http://127.0.0.1:9')
  assert.equal(empty.row.state,'unconfirmed');assert.equal(empty.stage,'example text')
  console.log('Passed R20: the dealer example counts only when the check answers it; a ready page with a broken check is unconfirmed.')
 })().catch(e=>{console.error(e);process.exitCode=1})
}

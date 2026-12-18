const cases=require('./cases.json')
function daily(date){
 const [name,question,a,b,,,source]=cases[Math.floor(date.getTime()/86400000)%cases.length]
 const lines=[]
 for(const word of question.split(' ')){
 if(!lines.length||lines.at(-1).length+word.length>71)lines.push(word)
 else lines[lines.length-1]+=' '+word
 }
 const esc=t=>t.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const text=(x,y,t,c,size,w=400)=>'<text x="'+x+'" y="'+y+'" font-family="DejaVu Sans,sans-serif" fill="'+c+'" font-size="'+size+'" font-weight="'+w+'">'+esc(t)+'</text>'
 const buttons=[a,b].map((label,i)=>'<rect x="'+(32+i*458)+'" y="220" width="440" height="56" rx="9" fill="#322d51"/>'+text(50+i*458,255,(i?'B   ':'A   ')+label,'#a3f1d9',20,700)).join('')
 return '<svg xmlns="http://www.w3.org/2000/svg" width="964" height="324" viewBox="0 0 964 324"><rect width="964" height="324" rx="16" fill="#191730"/>'+text(32,39,'DAILY DRIVE     /     '+date.toISOString().slice(0,10)+' UTC','#ffb89a',17,700)+text(726,39,'PLAY 3 CASES   ↗','#98e7d4',18,700)+text(32,87,name,'#fff0cf',34,700)+lines.map((l,i)=>text(32,129+i*29,l,'#dedbea',21)).join('')+buttons+text(32,307,source,'#b4afd0',14)+'</svg>'
}
module.exports=daily

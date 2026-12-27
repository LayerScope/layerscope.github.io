const $=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s))
const icons={book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',down:'m6 9 6 6 6-6',shuffle:'M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3q2 0 4-3m4-6q2-3 4-3h3m-3-3 3 3-3 3',play:'M6 4v16l13-8Z',reset:'M4 10a8 8 0 1 1 1 7M4 4v6h6',expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',mouse:'M5 3v17l5-5 4 7 3-2-4-6h7Z',close:'m5 5 14 14M5 19 19 5',pause:'M7 5h3v14H7zM14 5h3v14h-3z'}
function icon(k){return `<svg width="17" height="17" viewBox="0 0 24 24" fill="${['play','pause'].includes(k)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[k]}"/></svg>`}
all('[data-icon]').forEach(n=>n.innerHTML=icon(n.dataset.icon))
const liveNames=['Conv 1','Conv 2','Max pool','Conv 3','Dense','Logits'],dims=[[8,8,8],[8,8,12],[4,4,12],[4,4,16],[8,8,1],[5,2,1]],sub=indices,bl='#285ddb',rd='#e33e25',ink='#2a2622',soft='#6b6056',accent='#b63e13'
let names=liveNames,sample=0,sel=1,inf=false,log=false,channel=-1,s,a,b,u,ds,eps,kind,beta
const id=i=>'#'+String(i+1).padStart(3,'0'),fmt=n=>n===0?'0.00':n<.01||n>=1e5?n.toExponential(1):n.toFixed(2)
function shape(i){if(record)return record.layers[i].shape.join(' × ');return i===5?'10 logits':i===4?'64 units':dims[i].join(' × ')}
// The reference run uses the same sample, classifier and L-infinity budget.
let lastAttack='pgd',reference=null
function showExperiment(){
  if(record||!a||!b)return
  const random=kind==='random'
  if(!random)lastAttack=kind
  const other=random?lastAttack:'random'
  if(!reference||reference.sample!==sample||reference.eps!==eps||reference.kind!==other){
    const net=forward(perturb(s,eps,other))
    const distances=compare(a,net,false)
    reference={sample,eps,kind:other,label:net.label,l2:distances.map(d=>d.l2),peak:distances.map(d=>d.peak)}
  }
  const attack=lastAttack.toUpperCase()
  $('#activeLine').textContent=random?'Random noise':attack
  $('#referenceLine').textContent=random?attack:'Random noise'
  const number=(v,tone)=>'<strong class="'+tone+'">'+v+'</strong>'
  const clean=number(a.label,'original'),altered=number(b.label,'altered')
  const second=random?'Random noise':'The '+attack+' attack'
  const alternative=random?'the '+attack+' attack':'random noise'
  const different=a.label!==b.label
  $('#workTitle').innerHTML=random?'Where does random noise <em>grow?</em>':'Where does adversarial noise <em>grow?</em>'
  $('#intro').textContent='LayerScope shows which layers of a neural network amplify changes to an image and which dampen them.'
  const button=$('#swapNoise')
  if(eps===0){
    $('#resultStory').innerHTML='Both inputs are identical. The network predicts '+clean+' twice. Increase the pixel limit to see where the activations change.'
    button.textContent='Restore noise'
  }else{
    const result=different?second+' changes the prediction from '+clean+' to '+altered+'.':second+' leaves the prediction at '+clean+'.'
    $('#resultStory').innerHTML=result+' At the same per-pixel limit, '+alternative+' gives <b>'+reference.label+'</b>.'
    button.textContent=random?'Try '+attack+' attack':'Try random noise'
  }
}
$('#swapNoise').onclick=()=>{
  if(!eps)$('#eps').value='.125'
  else $('#kind').value=kind==='random'?lastAttack:'random'
  update()
}
function comparisonValues(){
  if(record||!reference||reference.sample!==sample||reference.eps!==eps||reference.kind===kind)return null
  return inf?reference.peak:reference.l2
}
function describeLayer(){
  if(record)return
  const distance=ds[sel].d
  let text
  if(!eps)text='The two inputs match, so the activation difference is zero in every layer.'
  else if(sel===0)text='The first layer sets the reference distance of '+fmt(distance)+'. Select another layer to see how the gap changes.'
  else{
    const prev=ds[sel-1].d
    const change=fmt(prev)===fmt(distance)?'stays near '+fmt(distance):(distance>prev?'widens':'narrows')+' from '+fmt(prev)+' to '+fmt(distance)
    text='From '+names[sel-1]+' to '+names[sel]+', the gap '+change+'.'
    if(ds[sel].d===Math.max(...ds.map(r=>r.d)))text+=' This is the largest gap in this run.'
  }
  const baseline=comparisonValues()
  if(eps&&baseline)text+=' At '+names[sel]+', '+(kind==='random'?lastAttack.toUpperCase():'random noise')+' gives a gap of '+fmt(baseline[sel])+'.'
  $('#layerStory').textContent=text
}
function update(){
  s=model.test[sample];eps=+$('#eps').value;kind=$('#kind').value
  if(kind!=='random')lastAttack=kind
  a=forward(s.x);u=perturb(s,eps,kind);b=forward(u)
  $('#budget').textContent=eps.toFixed(3)
  $('#eps').style.background=`linear-gradient(90deg,#df5426 ${eps/.3*100}%,#dfdbd0 0)`
  $('#sample').innerHTML=`<canvas width="8" height="8"></canvas>Digit ${s.y} <span>${id(sample)}</span>${icon('down')}`
  const ctx=$('#sample canvas').getContext('2d')
  s.x.forEach((z,i)=>{ctx.fillStyle='hsl(28,10%,'+(12+87*z)+'%)';ctx.fillRect(i%8,Math.floor(i/8),1,1)})
  $('#alt').textContent=kind==='random'?'Random noise':'Adversarial'
  if($('#work').classList.contains('liveExperiment'))showExperiment()
  draw()
  if(!$('#neurons').hidden)Neurons.refresh()
}
function draw(){
  stopReplay()
  names=record?record.layers.map((z,i)=>savedLabel(i)):liveNames
  ds=record?record.layers.map(z=>({d:inf?z.linf:z.l2,delta:z.map?.delta||[],peak:z.map?Math.max(...z.map.delta):0})):compare(a,b,inf)
  beta=ds[0].d?ds.at(-1).d/ds[0].d:null
  $('.stats em').textContent='d'+sub[ds.length-1]+' / d₁'
  $('#ratio').textContent=beta===null?'-':fmt(beta)+'×'
  for(let [k,v] of Object.entries({two:!inf,inf,log,linear:!log}))$('#'+k).setAttribute('aria-pressed',v)
  $('#diagram').innerHTML=diagram()
  $('#plot').innerHTML=chart(true)
  inspect()
  syncPan()
}
function txt(x,y,t,size=15,color=ink,weight=500,align='middle'){return `<text x="${x}" y="${y}" text-anchor="${align}" font-size="${size}" fill="${color}" font-weight="${weight}">${t}</text>`}
const svgStart=(w,h)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="DM Sans,Arial,sans-serif">`
function digit(x,y,v,col){
  let out=`<rect x="${x-39}" y="${y-39}" width="78" height="78" rx="11" fill="white" stroke="${col}" stroke-width="2"/><clipPath id="clip${y}"><rect x="${x-35}" y="${y-35}" width="70" height="70" rx="7"/></clipPath><g clip-path="url(#clip${y})"><rect x="${x-35}" y="${y-35}" width="70" height="70" fill="#241f1e"/>`
  v.forEach((z,i)=>out+=`<rect x="${x-35+i%8*8.75}" y="${y-35+Math.floor(i/8)*8.75}" width="8.8" height="8.8" fill="white" opacity="${z}"/>`)
  return out+'</g>'
}
function cells(i,arr){
  const [h,w,c]=dims[i]
  return Array.from({length:h*w},(_,k)=>Math.max(...arr.slice(k*c,(k+1)*c)))
}
function layer(i){return `data-layer="${i}" tabindex="0" role="button" aria-label="${names[i]}, deviation ${fmt(ds[i].d)}" aria-pressed="${sel===i}"`}
function diagram(){
  const {n,W,xs}=geometry()
  let out=svgStart(W,339)+`<defs>
  <linearGradient id="glass" x1="0" y1="0" x2=".95" y2="1"><stop stop-color="#ffebce"/><stop offset=".48" stop-color="#ffcd98"/><stop offset="1" stop-color="#ffebd3"/></linearGradient>
  <linearGradient id="side"><stop stop-color="#e8a143"/><stop offset="1" stop-color="#ffdbb9"/></linearGradient>
  <radialGradient id="shadow"><stop stop-color="#89551a" stop-opacity=".17"/><stop offset="1" stop-color="#b67e2e" stop-opacity="0"/></radialGradient></defs>`
  const baseline=$('#work').classList.contains('liveExperiment')?comparisonValues():null
  const top=108,scale=Math.max(record?0:inf?7:15,...ds.map(x=>x.d),...(baseline||[]))||1,heights=ds.map(x=>top+114*x.d/scale)
  for(let i=0;i<n-1;i++)for(let k=0;k<11;k++){
    let y=54+k*18,z=54+((k*7+i)%11)*18
    out+=`<path d="M${xs[i]+30} ${y}L${xs[i+1]-30} ${z}" stroke="#b37c37" opacity=".24" stroke-width=".9"/>`
  }
  xs.forEach((x,i)=>{
    const preview=record?.layers[i].map
    const [h,w]=record?[preview?.rows||0,preview?.cols||0]:dims[i],width=record?88:[91,91,80,80,72,54][i],height=record?208:[218,218,202,202,196,188][i],dep=record?11:[13,16,13,16,7,6][i],right=width/2,left=-right,H=height/2,Y=145
    let M=record?ds[i].delta:cells(i,ds[i].delta)
    out+=`<g ${layer(i)}><rect x="${x-67}" y="4" width="134" height="334" fill="transparent"/><ellipse cx="${x}" cy="266" rx="76" ry="14" fill="url(#shadow)"/><g transform="translate(${x} ${Y}) skewY(-29)">`
    for(let k=dep;k>0;k-=4)out+=`<rect x="${left-k}" y="${-H-k*.53}" width="${width}" height="${height}" rx="3" stroke="#c77936" stroke-opacity=".6" fill="url(#side)" fill-opacity=".52"/>`
    out+=`<rect class="frame" x="${left}" y="${-H}" width="${width}" height="${height}" rx="3" fill="url(#glass)" fill-opacity=".96" stroke="${sel===i?accent:'#de8f51'}" stroke-width="${sel===i?2:1.3}"/>`
    for(let k=0;k<h*w;k++){
      let v=M[k]/(ds[i].peak||1),cx=left+(k%w+.5)*width/w,cy=-H+(Math.floor(k/w)+.5)*height/h,r=Math.min(width/w*.32,6.2)
      out+=`<ellipse cx="${cx}" cy="${cy}" rx="${r}" ry="${r*1.47}" fill="#9d400e" fill-opacity="${.09+.88*v}" stroke="#fff7d2" stroke-opacity=".7" stroke-width=".7"/>`
    }
    out+='</g>'
    if(i===sel)out+=`<rect x="${x-48}" y="278" width="96" height="26" rx="13" fill="#ffebcf"/>`
    out+=txt(x,297,names[i],16,i===sel?accent:ink,600)+txt(x,323,'d'+sub[i]+' = '+fmt(ds[i].d),15,soft,450)+'</g>'
  })
  const cubic=(x,y,X,Y)=>`C${x+(X-x)*.47} ${y} ${x+(X-x)*.53} ${Y} ${X} ${Y}`
  out+='<g pointer-events="none">'
  for(let i=0;i<n;i++)if(heights[i]-top>12){
    let x=xs[i],lo=heights[i]-7,hi=top+7
    out+=`<path d="M${x} ${hi}V${lo}" stroke="#67421d" stroke-dasharray="3 3" stroke-width="1.5"/>`
    if(lo-hi>9)out+=`<path d="M${x-3.5} ${hi+5}l3.5-6 3.5 6Z M${x-3.5} ${lo-5}l3.5 6 3.5-6Z" fill="#67421d"/>`
  }
  for(let j=0;j<2;j++){
    const col=j?rd:bl,net=j?b:a,Y=j?198:66,ys=j?heights:xs.map(()=>top)
    let path='M105 '+Y+cubic(105,Y,xs[0],ys[0])
    for(let i=1;i<n;i++)path+=cubic(xs[i-1],ys[i-1],xs[i],ys[i])
    path+=cubic(xs[n-1],ys[n-1],W-122,Y)
    out+=`<path d="${path}" stroke="white" stroke-opacity=".8" stroke-width="5" fill="none"/><path d="${path}" stroke="${col}" stroke-width="3.25" class="signal" fill="none" ${j&&scale&&ds.every(z=>!z.d)?'stroke-dasharray="6 6"':''}/>`
    xs.forEach((x,i)=>out+=`<circle cx="${x}" cy="${ys[i]}" r="${j&&scale&&ds.every(z=>!z.d)?3:6.5}" fill="${col}" stroke="white" stroke-width="1.8"/>`)
    if(record){out+=savedEnds(j,Y,col,W);continue}
    out+=digit(63,Y,j?u:s.x,col)+txt(63,Y+61,j?(kind==='random'?'Noisy':'Adversarial'):'Clean',15,col,600)
    out+=`<circle cx="1078" cy="${Y}" r="4" fill="${col}"/>`+txt(1101,Y+9,net.label,40,col,600)+txt(1160,Y+5,(net.prob[net.label]*100).toFixed(1)+'%',16,ink,550)
  }
  if(record){
    let pred=record.predictions,changed=pred&&pred[0].label!==pred[1].label
    out+=txt(63,297,'Input pair',16,ink,600)+txt(63,323,record.imgs?'Preview':'No preview',14,soft)+txt(W-67,297,pred?'Prediction':'Output',16,ink,600)+txt(W-67,323,pred?(changed?'Class changed':'Unchanged'):'Recorded',14,changed?rd:soft)
    return out+'</g></svg>'
  }
  const status=a.label===b.label?'Unchanged':'Class changed'
  out+=txt(63,297,'Input',16,ink,600)+txt(63,323,'8 × 8',15,soft)+txt(1133,297,'Prediction',16,ink,600)+txt(1133,323,status,15,a.label===b.label?soft:rd)
  return out+'</g></svg>'
}
function chart(showComparison=false){
  let out=svgStart(620,207)
  const secondary=showComparison&&$('#work').classList.contains('liveExperiment')?comparisonValues():null
  const vals=ds.map(x=>x.d),combined=secondary?vals.concat(secondary):vals,max=Math.max(...combined),pos=combined.filter(x=>x>0)
  if(log&&!pos.length)return out+txt(310,105,'All deviations are zero. Log scale requires positive values.',17,soft)+'</svg>'
  const power=10**Math.floor(Math.log10((max||1)/4)),step=[1,1.5,2,2.5,3,4,5,6,8,10].find(x=>x*power*4>=max)*power
  const min=log?Math.floor(Math.log10(Math.min(...pos))):0,high=log?Math.max(min+1,Math.ceil(Math.log10(max))):4*step
  const x=i=>62+i*515/(ds.length-1),y=v=>164-144*((log?Math.log10(v):v)-min)/(high-min)
  let n=log?high-min:4
  for(let i=0;i<=n;i+=Math.max(1,Math.ceil(n/6))){
    let q=log?10**(min+i):i*step,Y=y(q)
    out+=txt(44,Y+5,q&& (q<.01||q>9999)?q.toExponential(0):Number(q.toPrecision(3)),14,soft,400,'end')+`<path d="M55 ${Y}H600" stroke="#e0d9cd" stroke-dasharray="4 4"/>`
  }
  const pts=vals.map((v,i)=>log&&!v?null:x(i)+' '+y(v)),path=pts.map((p,i)=>p?(pts[i-1]?'L':'M')+p:'').join('')
  out+=`<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ed6735" stop-opacity=".2"/><stop offset="1" stop-color="#ed6735" stop-opacity=".015"/></linearGradient></defs>`
  if(pts.every(Boolean))out+=`<path d="${path}V164H62Z" fill="url(#fade)"/>`
  if(secondary){
    const points=secondary.map((v,i)=>log&&!v?null:x(i)+' '+y(v))
    const line=points.map((p,i)=>p?(points[i-1]?'L':'M')+p:'').join('')
    out+=`<path d="${line}" fill="none" stroke="#514b62" stroke-width="2.3" stroke-dasharray="6 5"/>`
    secondary.forEach((v,i)=>{
      if(points[i])out+=`<circle cx="${x(i)}" cy="${y(v)}" r="4.5" fill="white" stroke="#514b62" stroke-width="2"/>`
    })
  }
  out+=`<path d="${path}" stroke="${rd}" stroke-width="2.7" fill="none"/>`
  vals.forEach((v,i)=>{
    out+=`<g ${layer(i)}><rect x="${x(i)-40}" y="0" width="80" height="205" fill="transparent"/>`
    if(pts[i]){
      if(i===sel)out+=`<path d="M${x(i)} ${y(v)}V164" stroke="${rd}" stroke-opacity=".55" stroke-dasharray="3 3"/><circle cx="${x(i)}" cy="${y(v)}" r="12" fill="#ffd5be"/>`
      out+=`<circle cx="${x(i)}" cy="${y(v)}" r="6" fill="${rd}" stroke="white" stroke-width="2"/>`
    }
    if(ds.length<=6||i===sel||i%Math.ceil(ds.length/6)===0)out+=txt(x(i),191,ds.length>6?i+1:record?esc(shorten(record.layers[i].name.startsWith('encoder.layers.encoder_layer_')?names[i]:record.layers[i].name,10)):names[i],14,i===sel?ink:soft,i===sel?650:400)
    out+='</g>'
  })
  return out+'</svg>'
}
function inspect(){
  if(record)return inspectSaved()
  describeLayer()
  const [h,w,c]=dims[sel],data=ds[sel],p=a.acts[sel],q=b.acts[sel],ch=channel<0?data.idx%c:channel
  $('#steps').innerHTML=names.map((n,i)=>`<button ${layer(i)}>${i+1}</button>`).join('')
  $('#layerInfo').innerHTML=`<b>${names[sel]}</b><span>${shape(sel)}</span><strong>d${sub[sel]} = ${fmt(data.d)}</strong>`
  const labels=['Clean',kind==='random'?'Noisy':'Adversarial','|Difference|']
  $('#maps').innerHTML=labels.map(t=>`<div class="map"><canvas width="360" height="360" aria-label="${t} activation map"></canvas>${t}</div>`).join('')
  const lo=Math.min(0,...p,...q),hi=Math.max(0,...p,...q)
  const channels=c>1?`<select id="channel" aria-label="Channel"><option value="-1">Peak channel (${data.idx%c+1})</option>${Array.from({length:c},(_,i)=>`<option value="${i}">Channel ${i+1}</option>`).join('')}</select>`:sel===5?'Logits 0–9 in row order. ':'64 units in row order. '
  $('#hint').innerHTML=channels+'<span id="values"></span>'
  if(c>1){$('#channel').value=channel;$('#channel').onchange=e=>{channel=+e.target.value;inspect()}}
  let best=0
  for(let j=0;j<w*h;j++)if(data.delta[j*c+ch]>data.delta[best*c+ch])best=j
  function paint(k){
    const idx=k*c+ch
    $('#values').textContent=(c===1?(sel===5?'Class '+k:'Unit '+(k+1)):'['+(Math.floor(k/w)+1)+','+(k%w+1)+']')+'  '+p[idx].toFixed(2)+' → '+q[idx].toFixed(2)+'   |Δ| '+data.delta[idx].toFixed(2)
    all('.map canvas').forEach((cv,t)=>{
      const g=cv.getContext('2d'),arr=[p,q,data.delta][t],start=t===2?[255,241,232]:[255,248,221],end=t===2?[206,53,19]:[130,65,14]
      g.fillStyle='white';g.fillRect(0,0,360,360)
      for(let j=0;j<h*w;j++){
        let z=arr[j*c+ch],v=t===2?z/(data.peak||1):(z-lo)/(hi-lo||1),x=j%w*360/w,y=Math.floor(j/w)*360/h
        g.fillStyle='rgb('+start.map((a,i)=>Math.round(a+(end[i]-a)*v)).join(',')+')'
        g.fillRect(x,y,360/w-2,360/h-2)
        if(k===j){g.lineWidth=5;g.strokeStyle=v>.48?'#fff':'#2a2622';g.strokeRect(x+4,y+4,360/w-10,360/h-10)}
      }
    })
  }
  all('.map canvas').forEach(el=>{
    el.onpointermove=e=>{const k=Math.min(h-1,Math.floor(h*e.offsetY/el.clientHeight))*w+Math.min(w-1,Math.floor(w*e.offsetX/el.clientWidth));if(k>=0)paint(k)}
    el.onpointerleave=()=>paint(best)
  })
  paint(best)
}
function pick(i){sel=i;channel=-1;draw()}
function choose(i){sample=i;channel=-1;update()}
document.addEventListener('click',e=>{
  let l=e.target.closest('[data-layer]')
  if(l){pick(+l.dataset.layer);centerLayer()}

})
document.addEventListener('keydown',e=>{
  let l=e.target.closest('[data-layer]')
  if(l&&['Enter',' '].includes(e.key)){e.preventDefault();let parent=l.closest('#steps,#diagram,#plot').id;pick(+l.dataset.layer);$('#'+parent+' [aria-pressed=true]').focus()}
  if(e.key==='Escape'&&document.body.classList.contains('focus'))$('#exitFocus').click()
})
$('#kind').onchange=update
$('#eps').oninput=update
$('#two').onclick=()=>{inf=false;draw()}
$('#inf').onclick=()=>{inf=true;draw()}
$('#linear').onclick=()=>{log=false;draw()}
$('#log').onclick=()=>{log=true;draw()}
$('#reset').onclick=()=>{inf=log=false;sel=1;$('#eps').value=.125;$('#kind').value='pgd';choose(0);$('.pan').scrollLeft=0}
$('#shuffle').onclick=()=>choose((sample+1+Math.floor(Math.random()*359))%360)
function gallery(filter){
  $('#filters').innerHTML=Array.from({length:11},(_,k)=>`<button data-f="${k-1}" aria-pressed="${filter===k-1}">${k?k-1:'All'}</button>`).join('')
  const holder=$('#samples');holder.replaceChildren()
  model.test.forEach((v,i)=>{
    if(filter!==-1&&filter!==v.y)return
    let btn=document.createElement('button')
    btn.setAttribute('aria-pressed',i===sample);btn.setAttribute('aria-label','Sample '+id(i)+', digit '+v.y)
    btn.innerHTML='<canvas width="8" height="8"></canvas>'+id(i)
    const ctx=btn.firstChild.getContext('2d')
    v.x.forEach((z,j)=>{ctx.fillStyle='hsl(28,10%,'+(9+z*91)+'%)';ctx.fillRect(j%8,Math.floor(j/8),1,1)})
    btn.onclick=()=>{choose(i);navigate($('#picker .back').href)}
    holder.append(btn)
  });$('#count').textContent=holder.childElementCount+' samples'
}
$('#filters').onclick=e=>{if(e.target.dataset.f)gallery(+e.target.dataset.f)}
let timer=0
function stopReplay(){
  cancelAnimationFrame(timer)
  $('#run').innerHTML=icon('play')+'Replay'
  all('#diagram .runner').forEach(n=>n.remove())
  all('#diagram .signal').forEach(n=>n.style.opacity='')
}
$('#run').onclick=()=>{
  stopReplay()
  $('#run').innerHTML=icon('play')+'Restart'
  const {xs,W}=geometry()
  const paths=all('#diagram .signal')
  const group=paths[0].parentNode
  const runners=paths.map((p,i)=>{
    p.style.opacity='.18'
    const g=document.createElementNS('http://www.w3.org/2000/svg','g')
    g.setAttribute('class','runner')
    g.innerHTML=`<path fill="none" stroke-width="3.2" stroke="${i?rd:bl}" d="${p.getAttribute('d')}"/><circle r="16" opacity=".22" fill="${i?rd:bl}"/><circle r="7" stroke="#fff" stroke-width="2" fill="${i?rd:bl}"/>`
    group.append(g)
    return {g,p,len:p.getTotalLength()}
  })
  let start=performance.now(),last=-1
  const frame=now=>{
    let t=Math.min(1,(now-start)/Math.max(4700,xs.length*520)),x=105+t*(W-227)
    const k=xs.filter(cx=>cx<=x).length-1
    if(k!==last&&k>=0){
      sel=last=k;channel=-1
      const tmp=document.createElement('div')
      tmp.innerHTML=diagram()
      all('#diagram [data-layer]').forEach((n,i)=>n.replaceWith(tmp.querySelector('[data-layer="'+i+'"]')))
      $('#plot').innerHTML=chart(true)
      inspect()
      syncPan()
    }
    for(const {p,g,len} of runners){
      let l=0,r=len
      for(let j=0;j<14;j++){
        const m=(l+r)/2
        if(p.getPointAtLength(m).x<x)l=m;else r=m
      }
      let pt=p.getPointAtLength(r)
      g.firstElementChild.setAttribute('stroke-dasharray',r+' '+(len+2))
      g.querySelectorAll('circle').forEach(n=>{n.setAttribute('cx',pt.x);n.setAttribute('cy',pt.y)})
    }
    const pan=$('.pan')
    if(pan.scrollWidth>pan.clientWidth)pan.scrollLeft=x/W*pan.scrollWidth-pan.clientWidth/2
    if(t<1)timer=requestAnimationFrame(frame);else stopReplay()
  }
  timer=requestAnimationFrame(frame)
}
function download(ext,data,type){
  const link=document.createElement('a')
  link.download=record?'layerscope-'+record.model.replace(/[^A-Za-z0-9_-]/g,'-')+'-'+(inf?'linf':'l2')+'.'+ext:'layerscope-'+(sample+1)+'-'+kind+'-'+eps+'-'+(inf?'linf':'l2')+'.'+ext
  link.href=URL.createObjectURL(new Blob([data],{type}))
  $('#saved').textContent=ext.toUpperCase()+' download started.';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000)
}
$('#csv').onclick=()=>record?saveDistances():download('csv',['sample,dataset_index,truth,clean_class,perturbed_class,method,epsilon,layer,l2,linf,ratio_l2,ratio_linf',...ds.map((r,i)=>[sample+1,s.id,s.y,a.label,b.label,kind,eps,names[i],r.l2,r.peak,ds[0].l2?ds[5].l2/ds[0].l2:'',ds[0].peak?ds[5].peak/ds[0].peak:''].join(','))].join('\n'),'text/csv')
$('#json').onclick=()=>record?download('json',JSON.stringify(record.raw),'application/json'):download('json',JSON.stringify({sample:sample+1,datasetIndex:s.id,truth:s.y,method:kind,epsilon:eps,norm:inf?'linf':'l2',ratio:beta,clean:s.x,perturbed:[...u],cleanProb:[...a.prob],perturbedProb:[...b.prob],layers:ds.map((r,i)=>({name:names[i],shape:i<4?dims[i]:[r.delta.length],l2:r.l2,linf:r.peak,clean:[...a.acts[i]],perturbed:[...b.acts[i]]}))}),'application/json')
function figure(){
  if(record)return saveFigure()
  let out=svgStart(1260,717).replace('viewBox','width="1260" height="717" viewBox')+'<rect width="100%" height="100%" fill="white"/>'+txt(30,44,'Adversarial noise amplification',28,ink,650,'start')
  out+=txt(30,76,`Digits CNN   ·   Sample ${id(sample)}   ·   True label ${s.y}   ·   ${$('#kind').selectedOptions[0].text}   ·   ε = ${eps}   ·   ${inf?'ℓ∞':'ℓ₂'} distance`,17,soft,400,'start')
  out+=diagram().replace('<svg ','<svg x="30" y="93" width="1200" height="339" ')+chart().replace('<svg ','<svg x="562" y="475" width="645" height="215" ')
  out+=txt(50,512,'Layer-wise deviation',23,ink,600,'start')+txt(50,557,'Net amplification    '+(beta===null?'undefined':fmt(beta)+'×'),26,accent,600,'start')+txt(50,598,'dᵢ = ‖aᵢ(x′) − aᵢ(x)‖'+(inf?'∞':'₂')+'      β = d₆ / d₁',22,ink,500,'start')+txt(50,639,'Gaps scale linearly with deviation. Dots show local',16,soft,400,'start')+txt(50,662,'absolute changes relative to each layer’s maximum.',16,soft,400,'start')+txt(1200,464,log?'Log scale':'Linear scale',15,soft,400,'end')
  return out+'</svg>'
}

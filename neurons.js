'use strict'
const Neurons=(()=>{
  const {labels,hwc,sizes}=TraceGraph
  const canvas=$('#nCanvas'),canvases=[canvas,$('#nCanvasB')]
  const contexts=canvases.map(el=>el.getContext('2d'))
  let ctx=contexts[0],pass='delta',previousPass='delta',previousMode='local',previousUnit
  const secondName=()=>kind==='random'?'Random noise':'Adversarial'
  const isRaw=()=>pass!=='delta'
  const fields=()=>pass==='both'?['a','b']:[pass]
  const valueColor=(x,key)=>key==='delta'?signColor(x):x>0?'#007e71':x<0?'#8750be':'#c4beb3'
  const strength=(n,key)=>key==='delta'?n.strength:Math.sqrt(Math.abs(n[key])/n.range)
  const nameOf=key=>key==='a'?'Clean':key==='b'?secondName():'Difference'
  const controls=$('.controls'),rail=$('.rail')
  const view={yaw:.56,pitch:.235,zoom:1,dx:0,dy:0,pan:false}
  const color={red:'#da3b22',blue:'#255ad8',gray:'#bab4a9',ink:'#332a20',gold:'#ffb21b'}
  const signColor=x=>x>0?color.red:x<0?color.blue:color.gray
  const signed=(x,d=4)=>x===0?'0':(x>0?'+':'−')+decimal(Math.abs(x),d)
  const decimal=(x,d=4)=>x===0?'0':Math.abs(x)<.0001?x.toExponential(2):x.toFixed(d)
  const deltaText=x=>'<span style="color:'+(x?signColor(x):'#716852')+'">'+signed(x)+'</span>'
  const tag=n=>n.l===6?'Digit '+n.i:n.l===5?'Unit '+(n.i+1):(n.l?'Ch '+(n.ch+1)+' · ':'')+'R'+(n.row+1)+' C'+(n.col+1)
  const opt=(v,t)=>'<option value="'+v+'">'+t+'</option>'
  let inspectManually=false
  let graph,selected,target,path=[],mode='local',dir='in',active=false,lastPair
  // Store the choice separately from its digit, even if both predictions agree.
  let classChoice='perturbed'
  function traceIndex(){
    if(classChoice==='perturbed')return b.label
    if(classChoice==='clean')return a.label
    return Number(classChoice)
  }
  let visible=[],scheduled=0,anim=null,drag=null,hover=null,points=[],world
  let width=0,height=0,scale=1,dpr=1
  const on=(id,fn)=>$(id).onclick=fn
  function init(){
    graph=TraceGraph.connect()
    $('#nFixedClasses').innerHTML=Array.from({length:10},(_,i)=>opt(i,'Digit '+i)).join('')
    $('#nLayer').innerHTML=labels.map((name,l)=>opt(l,name)).join('')
    // Each convolutional sheet is a mosaic of channels, each with its real H x W grid.
    const cols=[1,2,3,3,4,1,1],depth=[156,194,223,163,193,130,0],high=[163,273,273,188,220,163,246]
    for(const layer of graph.layers)for(const n of layer){
      const {l,ch,row,col}=n,[h,w,c]=hwc[l],across=cols[l],down=c/across
      const gap=l===0||l>=5?0:.9
      const rows=down*(h+gap)-gap,columns=across*(w+gap)-gap
      n.x=(l-3)*192
      n.y=high[l]*((row+Math.floor(ch/across)*(h+gap))/(rows-1)-.5)
      n.z=columns===1?0:depth[l]*((col+ch%across*(w+gap))/(columns-1)-.5)
      n.radius=[6.3,3.05,2.45,3.8,3.55,5.35,7.3][l]
    }
    points=graph.layers.flat()
    new ResizeObserver(()=>{if(active){resize();request()}}).observe(canvas)
  }
  function pair(){
    $('#nPair').innerHTML=[a,b].map((net,j)=>'<div><canvas width="8" height="8"></canvas><span>'+(j?secondName():'Clean')+'<b>'+net.label+' <small>'+(net.prob[net.label]*100).toFixed(1)+'%</small></b></span></div>').join('')
    all('#nPair canvas').forEach((cv,j)=>{
      const c=cv.getContext('2d')
      ;(j?u:s.x).forEach((z,i)=>{c.fillStyle='hsl(28,10%,'+(10+89*z)+'%)';c.fillRect(i%8,Math.floor(i/8),1,1)})
    })
  }
  function refresh(){
    if(!active)return
    stop()
    const changed=lastPair!==a
    if(changed){
      graph.setPair(s.x,u,a,b)
      for(const layer of graph.layers){
        const peak=Math.max(...layer.map(n=>Math.abs(n.delta)))||1
        const range=Math.max(...layer.map(n=>Math.max(Math.abs(n.a),Math.abs(n.b))))||1
        for(const n of layer){n.range=range;n.strength=Math.sqrt(Math.abs(n.delta)/peak)}
      }
      pair();lastPair=a
    }
    if(mode==='trace'){
      $('#nTarget option[value="perturbed"]').textContent=secondName()+' prediction ('+b.label+')'
      $('#nTarget option[value="clean"]').textContent='Clean prediction ('+a.label+')'
      setTarget(traceIndex(),!selected||selected===target)
    }else{
      // A shared selection is for comparison. Keep it off the output column
      // until the reader explicitly chooses a logit.
      if(!selected||!inspectManually){
        selected=graph.layers[5].reduce((best,n)=>Math.abs(n.delta)>Math.abs(best.delta)?n:best)
      }
      rebuild()
    }
  }
  function layout(){
    const trace=mode==='trace',both=pass==='both',raw=isRaw(),other=secondName()
    $('#nTitle').innerHTML=trace?'Output <em>trace</em>':'Neuron <em>explorer</em>'
    $('#nIntro').textContent=trace?'Follow either prediction or pick a fixed digit. Both values show the same class’s score before softmax.':{
      a:'Each dot shows one activation for the original image. Links show weighted inputs to the next layer.',
      b:'Each dot shows one activation after '+(kind==='random'?'random noise':'the attack')+'. Links show weighted inputs to the next layer.',
      delta:'Each dot shows one activation change ('+other.toLowerCase()+' minus clean). Select a dot to inspect its connections.',
      both:'The filled numbers mark predictions. The rings mark the same neuron in both networks so you can compare its values.'
    }[pass]
    $('#nSwitch').href=trace?'/neurons/':'/trace/'
    $('#nSwitch').textContent=trace?'Back to neuron explorer':'Trace an output'
    $('#nInspectLink').href=location.pathname+'#nDetails'
    $('#nMode').hidden=$('#nPass').hidden=trace
    $('#nAnalysis').hidden=$('#nScope').hidden=!trace
    $('#nAdv').textContent=other
    for(const el of all('#nPass button'))el.setAttribute('aria-pressed',el.dataset.pass===pass)
    $('#nRight').hidden=$('#nLeftTitle').hidden=!both
    $('#nPanels').classList.toggle('split',both)
    const title=(net,label)=>label+'<span>Predicted <b>'+net.label+'</b> '+(100*net.prob[net.label]).toFixed(1)+'%</span>'
    $('#nLeftTitle').innerHTML=title(a,'Clean')
    $('#nRightTitle').innerHTML=title(b,other)
    const key=$('#nKey')
    key.classList.toggle('raw',raw)
    key.innerHTML=(raw?['Positive','Negative','Zero']:['Increase','Decrease','Unchanged']).map((label,i)=>'<span class="n-'+['red','blue','gray'][i]+'">'+label+'</span>').join('')
    key.innerHTML+='<span class="n-ring">Inspected</span>'
    fields().forEach((k,i)=>canvases[i].setAttribute('aria-label',nameOf(k)+' network. '+(k==='delta'?'':('Predicted digit '+(k==='a'?a:b).label+'. '))+'Drag to rotate. Shift and drag to pan. Left and right change layers. Up and down select a unit.'))
    resize()
  }
  function setTarget(index,follow=true){
    const r=graph.trace(index)
    target=r.target;path=r.path
    if(follow){selected=target;dir='in'}
    rebuild()
  }
  function setCut(){
    const threshold=+$('#nCut').value
    $('#nPercent').textContent=threshold+'%'
    $('#nCut').style.background='linear-gradient(90deg,#df5426 '+threshold+'%,#e1dcd2 0)'
    const keys=fields(),raw=isRaw()
    const scope=mode==='adjacent'?'each direction':mode==='trace'?'each layer pair':raw?'each layer pair across both passes':'each layer pair'
    const noun=mode==='trace'?'score contribution':raw?'input term':'effect'
    $('#nCutHelp').textContent=threshold===0?'Showing all '+(mode==='adjacent'?'neighbor ':'')+'links, including inactive ones.':('Hides links below '+threshold+'% of the largest absolute '+noun+' in '+scope+'.')
    $('#nCut').setAttribute('aria-valuetext',threshold?threshold+'% of peak magnitude':'All links')
    const columns=keys.map(k=>raw?k:mode==='trace'?'trace':'local')
    visible=keys.map(()=>[])
    for(let l=1;l<=6;l++){
      const list=mode==='adjacent'?(l===selected.l?selected.incoming:l===selected.l+1?selected.outgoing:[]):graph.groups[l]
      let peak=0
      // Raw views always use the same peak over the two passes.
      for(const e of list)peak=raw?Math.max(peak,Math.abs(e.a),Math.abs(e.b)):Math.max(peak,Math.abs(e[columns[0]]))
      columns.forEach((field,i)=>{
        for(const e of list){
          const v=e[field],strength=peak?Math.abs(v)/peak:0
          if(threshold&&(!v||strength*100<threshold))continue
          visible[i].push({from:e.from,to:e.to,strength,effect:v})
        }
      })
    }
    const counts=visible.map((list,i)=>(keys.length>1?nameOf(keys[i])+' ':'')+list.length.toLocaleString('en-US')).join(' · ')
    $('#nCount').textContent='1,866 values · '+counts+' of 87,328 links pass the filter'
    $('#nHover').textContent=help()
    request()
  }
  function explainPath(){
    const activePath=path.length>0
    const shown=activePath&&$('#nPathToggle').checked
    const legend=$('#nPathLegend')
    legend.classList.toggle('path-off',!shown)
    $('#nPathToggle').disabled=!activePath
    $('#nCanvas').setAttribute('aria-describedby','nPathMeaning')
    if(!activePath){
      $('#nPathMeaning').textContent=eps===0?'The inputs are identical, so no path changes the score.':'No individual path contributes a nonzero change to the class '+target.i+' logit.'
      return
    }
    const which=shown?'The yellow line marks':'Turn on “Show path” to see'
    $('#nPathMeaning').textContent=which+' the single path from a pixel to class '+target.i+' that raises or lowers its logit the most.'
  }
  function pathEffect(value,places){
    if(!value)return 'leave the logit unchanged'
    return (value>0?'raise':'lower')+' the logit by '+decimal(Math.abs(value),places)
  }
  function rebuild(){
    for(const el of all('#nMode button'))el.setAttribute('aria-pressed',String(el.dataset.mode===mode))
    layout()
    $('#nPathLegend').hidden=mode!=='trace'
    $('#nPathSection').hidden=mode!=='trace'||!path.length
    if(mode!=='trace')canvas.removeAttribute('aria-describedby')
    if(mode==='trace'){
      $('#nTarget').value=classChoice
      $('#nLogitLabel').textContent='Class '+target.i+' logit'
      $('#nCleanScore').textContent=decimal(target.a)
      $('#nOtherLabel').textContent=secondName()
      $('#nOtherScore').textContent=decimal(target.b)
      $('#nScoreChange').innerHTML='(Δ '+deltaText(target.delta)+')'
      explainPath()
      $('#nTerm').textContent='Contribution '+signed(target.bestTerm,6)
      $('#nPath').innerHTML=path.map((n,i)=>'<button data-nstep="'+i+'" aria-pressed="'+(selected===n)+'"><b>'+labels[i]+'</b><span>'+tag(n)+'</span></button>').join('')
      const direction=target.bestTerm>0?'raises':'lowers'
      $('#nExplain').textContent='This path alone '+direction+' the class '+target.i+' logit by '+decimal(Math.abs(target.bestTerm),6)+'. All paths together '+pathEffect(target.delta,4)+'. Individual contributions can reinforce or cancel one another.'
    }
    setCut();inspect();if(typeof NeuronAnalysis!=='undefined')NeuronAnalysis.refresh();request()
  }
  function inspect(){
    const n=selected,[h,w,c]=hwc[n.l]
    $('#nLayer').value=n.l
    $('#nChanLabel').hidden=c===1
    $('#nChan').innerHTML=Array.from({length:c},(_,k)=>opt(k,k+1)).join('')
    $('#nChan').value=n.ch
    $('#nUnitLabel span').textContent=n.l===6?'Digit':n.l===5?'Unit':'Position'
    $('#nUnit').innerHTML=Array.from({length:h*w},(_,i)=>opt(i,n.l===6?i:n.l===5?i+1:'R'+(Math.floor(i/w)+1)+' C'+(i%w+1))).join('')
    $('#nUnit').value=Math.floor(n.i/c)
    $('#nValues').innerHTML=['a','b','delta'].map(k=>'<div><small class="'+(fields().includes(k)?'current':'')+'">'+nameOf(k)+'</small><strong>'+(k==='delta'?deltaText(n.delta):decimal(n[k]))+'</strong></div>').join('')
    const map=$('#nMap')
    map.classList.toggle('dual',pass==='both')
    const cells=graph.layers[n.l].filter(m=>m.ch===n.ch)
    map.innerHTML=fields().map(k=>'<div><small>'+nameOf(k)+'</small><div class="n-grid" style="grid-template-columns:repeat('+(n.l===6?5:w)+',1fr)">'+cells.map(m=>{
      const alpha=m[k] ? .15+.85*strength(m,k) : .55
      const bg=valueColor(m[k],k)+Math.round(alpha*255).toString(16).padStart(2,'0')
      return '<button data-cell="'+m.i+'" aria-label="'+nameOf(k)+' '+tag(m)+' '+signed(m[k])+'" aria-pressed="'+(m===n)+'" style="background:'+bg+'">'+(n.l===6?m.i:'')+'</button>'
    }).join('')+'</div></div>').join('')
    const trace=mode==='trace'
    let txt=n.l===0?'Input intensity in [0, 1].':n.l===3?(isRaw()?'Maximum of four activations.':'Pool shares add to 1 across four candidates.'):n.l===6?'Raw score before softmax.'+(trace?' Select a digit to trace it.':''):isRaw()?'ReLU after adding bias '+signed(n.bias):'Pre-activation Δ '+signed(n.pre)+'<br>ReLU slope '+decimal(n.gate)
    $('#nMath').innerHTML='<b>'+tag(n)+'</b><p>'+txt+'</p>'+(trace?'Effect on logit '+target.i+' &nbsp;'+deltaText(n.trace):'')
    if(!n.incoming.length)dir='out'
    if(!n.outgoing.length)dir='in'
    $('#nIn').disabled=!n.incoming.length;$('#nOut').disabled=!n.outgoing.length
    links()
  }
  let ranked=[]
  function links(){
    const n=selected,inward=dir==='in'
    $('#nIn').setAttribute('aria-pressed',inward)
    $('#nOut').setAttribute('aria-pressed',!inward)
    const raw=isRaw(),trace=mode==='trace',keys=fields()
    const rank=e=>raw?Math.max(...keys.map(k=>Math.abs(e[k]))):Math.abs(e.local)
    ranked=[...(inward?n.incoming:n.outgoing)].sort((e,f)=>rank(f)-rank(e)||(raw?0:Math.abs(f.term)-Math.abs(e.term)))
    const pooling=ranked[0]?.to.l===3
    const sum=ranked.reduce((v,e)=>v+e.local,0)
    const prefix=ranked.length+' links '+(inward?'from '+labels[n.l-1]:'to '+labels[n.l+1])
    $('#nSum').innerHTML=prefix+' · '+(!inward?tag(n):raw?(pooling?'Winning inputs share ties equally':'Bias '+signed(n.bias)):'Sum of local effects '+deltaText(sum))
    let headers=[inward?'Source':'Destination']
    if(raw){
      if(!pooling)headers.push('Weight')
      for(const k of keys)headers.push(nameOf(k)+(pooling?' share':' term'))
    }else{
      headers.push(pooling?'Factor':'Weight','Before gate','Local effect')
      if(trace)headers.push('Logit '+target.i)
    }
    const header='<thead><tr>'+headers.map(t=>'<th>'+t+'</th>').join('')+'</tr></thead>'
    $('#nTable').innerHTML='<table>'+header+'<tbody>'+ranked.map((e,i)=>{
      const m=inward?e.from:e.to
      let row=['<button>'+tag(m)+'</button>']
      if(raw){
        if(!pooling)row.push(signed(e.w))
        for(const k of keys)row.push(signed(e[k]))
      }else{
        row.push(signed(pooling?e.coef:e.w),pooling?'-':signed(e.term),deltaText(e.local))
        if(trace)row.push(deltaText(e.trace))
      }
      return '<tr data-link="'+i+'">'+row.map(t=>'<td>'+t+'</td>').join('')+'</tr>'
    }).join('')+'</tbody></table>'
    $('#nTableHint').textContent=(raw?(pooling?'Max-pool winners pass their value on, splitting ties equally.':'Each term is the source activation times its weight, before bias and activation.'):'Sorted by absolute local effect.')+' Select a row to follow a link. The table includes filtered links.'
    $('#nTable').scrollTop=0
  }
  function select(n,center=false){
    stop()
    if(mode!=='trace')inspectManually=true
    selected=n;hover=null
    if(mode==='trace'&&n.l===6&&n!==target){
      classChoice=String(n.i)
      setTarget(n.i)
    }else rebuild()
    if(center)recenter(n)
    request()
  }
  function describe(n){
    const values=pass==='a'||pass==='b'?nameOf(pass)+' '+decimal(n[pass]):decimal(n.a)+' → '+decimal(n.b)+' · Δ '+signed(n.delta)
    return labels[n.l]+' · '+tag(n)+' · '+values
  }
  function help(){
    if(eps===0&&!isRaw())return 'ε = 0 · Both passes are identical'
    if(mode==='adjacent'&&visible.every(list=>!list.length))return 'No active links above the cutoff. Set strength to 0% to see all neighbors.'
    return describe(selected)
  }
  function resize(){
    const r=canvas.getBoundingClientRect()
    if(!r.width)return
    if(width&&height){
      view.dx*=r.width/width;view.dy*=(r.height-50)/(height-50)
    }
    width=r.width;height=r.height
    dpr=Math.min(window.devicePixelRatio||1,2)
    const cw=Math.round(width*dpr),ch=Math.round(height*dpr)
    for(const el of canvases)if(el.width!==cw||el.height!==ch){el.width=cw;el.height=ch}
  }
  function request(){if(active&&!scheduled)scheduled=requestAnimationFrame(paint)}
  function projection(){
    const c=Math.cos(view.yaw),s=Math.sin(view.yaw),p=Math.sin(view.pitch),q=Math.cos(view.pitch)
    const roll=Math.atan2(s*p,c),cr=Math.cos(roll),sr=Math.sin(roll)
    const dx=c*cr+s*p*sr,dy=q*sr,dz=s*cr-c*p*sr,yy=q*cr,yz=-s*sr-c*p*cr
    const fit=Math.min(width/((6*192*dx)+Math.abs(dz)*165+Math.abs(dy)*210+98),(height-67)/(Math.abs(yy)*290+Math.abs(yz)*233+14))
    scale=fit*view.zoom
    const center=width/2+view.dx,mid=(height-50)/2+view.dy
    world=(x,y,z)=>({x:center+scale*(x*dx+y*dy+z*dz),y:mid+scale*(y*yy+z*yz),depth:(z*c-x*s)*q+y*p})
    for(const n of points){
      const pt=world(n.x,n.y,n.z)
      n.px=pt.x;n.py=pt.y;n.depth=pt.depth
      n.r=Math.max(1.1,n.radius*scale*(.76+.36*(isRaw()?Math.sqrt(Math.max(Math.abs(n.a),Math.abs(n.b))/n.range):n.strength)))
    }
    points.sort((m,n)=>m.depth-n.depth)
  }
  function recenter(n){
    projection()
    if(n.px<16||n.px>width-16||n.py<15||n.py>height-62){
      view.dx+=width/2-n.px;view.dy+=(height-50)/2-n.py
      projection()
    }
    const stage=canvas.parentElement
    if(n.px<stage.scrollLeft+24||n.px>stage.scrollLeft+stage.clientWidth-24)stage.scrollLeft=n.px-stage.clientWidth/2
  }
  function line(x,y,X,Y){
    ctx.moveTo(x,y);ctx.lineTo(X,Y)
  }
  function circle(x,y,r,fill,stroke,lw=1){
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2)
    if(fill){ctx.fillStyle=fill;ctx.fill()}
    if(stroke){ctx.lineWidth=lw;ctx.strokeStyle=stroke;ctx.stroke()}
  }
  function paint(time){
    scheduled=0
    if(!active||!width)return
    projection()
    let step=7
    if(anim!==null){
      step=Math.max(0,(time-anim)/760)
      const stage=canvas.parentElement
      if(stage.clientWidth<width-1)stage.scrollLeft=world((Math.min(6,step)-3)*192,0,0).x-stage.clientWidth/2
      if(step>=6.4)stop();else request()
    }
    const counts=visible.map(list=>list.length)
    fields().forEach((k,i)=>render(contexts[i],k,visible[i],step,counts))
  }
  function render(context,key,visible,step,visibleCounts){
    ctx=context
    const tint=x=>valueColor(x,key)
    ctx.setTransform(dpr,0,0,dpr,0,0)
    ctx.clearRect(0,0,width,height)
    ctx.save()
    ctx.beginPath();ctx.rect(0,0,width,height-48);ctx.clip()
    ctx.lineCap='round'
    // Subtle channel boundaries keep the individual maps legible at high zoom.
    for(let l=0;l<6;l++){
      const [h,w,c]=hwc[l],nodes=graph.layers[l]
      for(let k=0;k<c;k++){
        const one=nodes[k],last=nodes[nodes.length-c+k],zpad=(last.z-one.z)/(w-1)*.5,ypad=(last.y-one.y)/(h-1)*.5
        const corners=[[one.y-ypad,one.z-zpad],[one.y-ypad,last.z+zpad],[last.y+ypad,last.z+zpad],[last.y+ypad,one.z-zpad]]
        ctx.beginPath()
        for(const [i,coord] of corners.entries()){
          const pt=world(one.x,...coord)
          if(!i)ctx.moveTo(pt.x,pt.y);else ctx.lineTo(pt.x,pt.y)
        }
        ctx.closePath();ctx.fillStyle=nColor(l,k,'#ffe5b6a6','#f5e7cf4d');ctx.fill()
        ctx.strokeStyle=nColor(l,k,'#d9964f99','#d2bc9c5c');ctx.lineWidth=.7;ctx.stroke()
      }
    }
    function nColor(l,k,yes,no){return selected.l===l&&selected.ch===k?yes:no}
    // Batch similar line widths and signs to keep all 87,328 edges available.
    const batches=new Map(),progress=step%1
    for(const e of visible){
      const l=e.to.l
      if(l-1>step)continue
      const sign=Math.sign(e.effect),bin=Math.floor(Math.sqrt(e.strength)*10)
      const moving=l>step
      const key=(sign+1)*32+bin+(moving?100:0)
      let batch=batches.get(key)
      if(!batch){batch={sign,bin,moving,edges:[]};batches.set(key,batch)}
      batch.edges.push(e)
    }
    const count=pass==='both'?Math.max(...visibleCounts):visible.length
    const density=mode==='adjacent'?1.3:Math.min(1,Math.sqrt(750/Math.max(1,count)))
    for(const batch of [...batches.values()].sort((a,b)=>a.bin-b.bin)){
      const {edges,sign,bin,moving}=batch,t=bin/10
      ctx.lineWidth=Math.max(.36,(.28+1.5*t*t)*Math.min(1.6,scale))
      ctx.strokeStyle=tint(sign)
      ctx.globalAlpha=sign?Math.min(.85,(.035+.49*t*t)*density):.07
      ctx.beginPath()
      for(const {from:p,to:q} of edges){
        if(moving)line(p.px,p.py,p.px+progress*(q.px-p.px),p.py+progress*(q.py-p.py))
        else line(p.px,p.py,q.px,q.py)
      }
      ctx.stroke()
    }
    ctx.globalAlpha=1
    const highlight=mode==='trace'&&$('#nPathToggle').checked&&path.length
    if(highlight){
      ctx.beginPath()
      for(let i=1;i<=Math.min(6,Math.ceil(step));i++){
        const p=path[i-1],q=path[i],t=Math.min(1,step-i+1)
        line(p.px,p.py,p.px+(q.px-p.px)*t,p.py+(q.py-p.py)*t)
      }
      ctx.lineWidth=4.4;ctx.strokeStyle='#613714';ctx.stroke()
      ctx.lineWidth=2.5;ctx.strokeStyle='#ffb719';ctx.stroke()
    }
    for(const n of points){
      if(n.px<-n.r||n.px>width+n.r||n.py<-n.r||n.py>height+n.r)continue
      const muted=mode==='adjacent'&&Math.abs(n.l-selected.l)>1
      const passed=n.l<=step
      ctx.globalAlpha=muted ? .21 : !passed ? .19 : n[key] ? .39+.61*strength(n,key) : .53
      circle(n.px,n.py,n.r,tint(n[key]),'#fffdf7',Math.min(.95,.58*scale))
      if(n.r>4&&n[key])circle(n.px-n.r*.28,n.py-n.r*.32,n.r*.23,'#ffffff61')
    }
    ctx.globalAlpha=1
    if(highlight)for(const n of path)if(n.l<=step){
      circle(n.px,n.py,n.r+2.6,'#ffbd26','#674011',1.4)
      circle(n.px,n.py,n.r,tint(n[key]),'#fffdf2',1)
    }
    for(const n of [selected,hover])if(n){
      circle(n.px,n.py,n.r+5,null,'white',4)
      circle(n.px,n.py,n.r+5,null,n===selected?'#29231e':'#d76c31',2)
      if(step>=n.l){
        circle(n.px,n.py,n.r,'#fffefa')
        ctx.globalAlpha=n[key] ? .39+.61*strength(n,key) : .53
        circle(n.px,n.py,n.r,tint(n[key]),'#fffefa')
        ctx.globalAlpha=1
      }
    }
    // Winner badges are calculated independently from each pass. Clicking
    // a digit only moves the inspector or the trace, never the prediction.
    const prediction=key==='a'?a.label:key==='b'?b.label:null
    ctx.textBaseline='middle';ctx.textAlign='center'
    for(const n of graph.layers[6]){
      const x=n.px+n.r+15,y=n.py,winner=n.i===prediction
      if(winner){
        ctx.fillStyle=key==='a'?'#2454bd':'#b93818'
        const h=width<760?14:20
        ctx.beginPath();ctx.roundRect(x-9,y-h/2,18,h,4);ctx.fill()
      }
      ctx.font=(winner?'700 ':'600 ')+(width<760?12:14)+'px "DM Sans",sans-serif'
      ctx.fillStyle=winner?'#fff':mode==='trace'&&n===target?'#ad380d':'#675e54'
      ctx.fillText(String(n.i),x,y+.5)
    }
    ctx.restore()
    ctx.textAlign='center';ctx.textBaseline='middle'
    for(let l=0;l<7;l++){
      const x=world((l-3)*192,0,0).x
      ctx.fillStyle=selected.l===l?'#b74011':color.ink;ctx.font='700 14px "DM Sans",sans-serif'
      ctx.fillText(labels[l],x,height-33)
      ctx.fillStyle='#837769';ctx.font='12px "DM Mono",monospace'
      ctx.fillText(String(sizes[l]),x,height-14)
    }
  }
  function stop(){anim=null;$('#nPlay').innerHTML=icon('play')+'Replay'}
  function zoom(factor,x=width/2,y=(height-50)/2){
    const newZoom=Math.max(.7,Math.min(12,view.zoom*factor)),ratio=newZoom/view.zoom
    view.dx=ratio*view.dx+(1-ratio)*(x-width/2)
    view.dy=ratio*view.dy+(1-ratio)*(y-(height-50)/2)
    view.zoom=newZoom;bound();request()
  }
  function bound(){
    const clamp=(x,b)=>Math.max(-b,Math.min(b,x))
    view.dx=clamp(view.dx,width*view.zoom*.52)
    view.dy=clamp(view.dy,height*view.zoom*.46)
  }
  function point(e){
    const r=e.currentTarget.getBoundingClientRect()
    return {x:e.clientX-r.left,y:e.clientY-r.top}
  }
  function hit(x,y){
    let best=null,dist=Infinity
    for(const n of graph.layers[6]){
      const d=(n.px+n.r+15-x)**2+(n.py-y)**2
      if(d<=100&&d<dist){best=n;dist=d}
    }
    for(const n of points){
      const d=(n.px-x)**2+(n.py-y)**2
      if(d<=Math.max(5,n.r+2)**2&&d<=dist){dist=d;best=n}
    }
    return best
  }
  for(const canvas of canvases){
    canvas.parentElement.onscroll=()=>{
      if(pass==='both')for(const c of canvases)if(c!==canvas)c.parentElement.scrollLeft=canvas.parentElement.scrollLeft
    }
    canvas.onpointerdown=e=>{
      if(drag||e.button!==0)return
      const p=point(e);drag={...p,id:e.pointerId,shift:view.pan||e.shiftKey,yaw:view.yaw,pitch:view.pitch,dx:view.dx,dy:view.dy}
      canvas.setPointerCapture(e.pointerId)
    }
    canvas.onpointermove=e=>{
      const {x,y}=point(e)
      if(drag){
        if(drag.id!==e.pointerId)return
        const dx=x-drag.x,dy=y-drag.y
        if(!drag.moved&&dx*dx+dy*dy<16)return
        drag.moved=true;hover=null
        if(drag.shift){view.dx=drag.dx+dx;view.dy=drag.dy+dy;bound()}
        else{
          view.yaw=Math.min(1.34,Math.max(.15,drag.yaw+dx*.005))
          view.pitch=Math.min(.88,Math.max(-.88,drag.pitch+dy*.006))
        }
        request()
      }else{
        const n=y<height-48?hit(x,y):null
        if(n!==hover){
          hover=n;canvas.style.cursor=n?'pointer':view.pan?'move':'grab'
          $('#nHover').textContent=n?describe(n):help()
          request()
        }
      }
    }
    canvas.onpointerup=e=>{
      if(!drag||e.pointerId!==drag.id)return
      const d=drag;drag=null
      if(!d.moved&&d.y<height-48){
        const n=hit(d.x,d.y)
        if(n)select(n)
      }
    }
    canvas.onlostpointercapture=canvas.onpointercancel=()=>drag=null
    canvas.onpointerleave=()=>{hover=null;$('#nHover').textContent=help();request()}
    canvas.addEventListener('wheel',e=>{
      if(e.ctrlKey||e.metaKey)return
      e.preventDefault();const p=point(e)
      zoom(Math.exp(-Math.sign(e.deltaY)*.13),p.x,p.y)
    },{passive:false})
    canvas.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return
      e.preventDefault()
      const l=Math.max(0,Math.min(6,selected.l+(e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0)))
      const i=l===selected.l?(selected.i+sizes[l]+(e.key==='ArrowUp'?-1:1))%sizes[l]:Math.min(sizes[l]-1,selected.i)
      select(graph.layers[l][i],true)
    }
  }
  on('#nPlay',()=>{
    if(anim!==null)stop()
    else{anim=performance.now();$('#nPlay').innerHTML=icon('pause')+'Stop'}
    request()
  })
  function buttonZoom(factor){
    const stage=canvas.parentElement
    const cx=stage.scrollLeft+stage.clientWidth/2
    if(Math.abs(selected.px-cx)<stage.clientWidth/2&&selected.py>0&&selected.py<height-48)zoom(factor,selected.px,selected.py)
    else zoom(factor,cx)
  }
  on('#nPlus',()=>buttonZoom(1.3))
  on('#nMinus',()=>buttonZoom(1/1.3))
  on('#nHome',()=>{
    Object.assign(view,{yaw:.56,pitch:.235,zoom:1,dx:0,dy:0,pan:false})
    for(const c of canvases){c.classList.remove('panMode');c.parentElement.scrollLeft=0;c.style.cursor='grab'}
    $('#nDrag').setAttribute('aria-pressed',false);canvas.style.cursor='grab';request()
  })
  on('#nDrag',()=>{
    view.pan=!view.pan
    for(const c of canvases){c.classList.toggle('panMode',view.pan);c.style.cursor=view.pan?'move':'grab'}
    $('#nDrag').setAttribute('aria-pressed',view.pan)
    canvas.style.cursor=view.pan?'move':'grab'
  })
  on('#nIn',()=>{dir='in';links()})
  on('#nOut',()=>{dir='out';links()})
  on('#nTable',e=>{
    const row=e.target.closest('[data-link]')
    if(row){const edge=ranked[+row.dataset.link];select(dir==='in'?edge.from:edge.to,true)}
  })
  on('#nPath',e=>{
    const step=e.target.closest('[data-nstep]')
    if(step)select(path[+step.dataset.nstep],true)
  })
  on('#nMap',e=>{
    const cell=e.target.closest('[data-cell]')
    if(cell)select(graph.layers[selected.l][+cell.dataset.cell],true)
  })
  $('#nLayer').onchange=e=>{
    const l=+e.target.value
    const intensity=n=>Math.max(...fields().map(k=>strength(n,k)))
    select((mode==='trace'&&path[l])||graph.layers[l].reduce((p,n)=>intensity(n)>intensity(p)?n:p),true)
  }
  $('#nChan').onchange=$('#nUnit').onchange=()=>{
    const l=selected.l
    select(graph.layers[l][+$('#nUnit').value*hwc[l][2]+Number($('#nChan').value)],true)
  }
  $('#nTarget').onchange=e=>{
    classChoice=e.target.value
    stop()
    setTarget(traceIndex());recenter(target)
  }
  $('#nCut').oninput=setCut
  $('#nPathToggle').onchange=()=>{explainPath();request()}
  for(const el of all('#nMode button'))el.onclick=()=>{stop();mode=el.dataset.mode;rebuild()}
  for(const el of all('#nPass button'))el.onclick=()=>{
    stop();hover=null;pass=el.dataset.pass
    rebuild()
    if(view.zoom>1)recenter(selected)
  }
  function enter(trace=false){
    if(!graph)init()
    active=true
    $('#nControls').append(controls)
    if(trace&&mode!=='trace'){
      previousPass=pass;previousMode=mode;previousUnit=selected
      mode='trace';pass='delta';selected=null
    }else if(!trace&&mode==='trace'){
      pass=previousPass;mode=previousMode;selected=previousUnit
    }
    $('#sample').href='/samples/?from='+(trace?'trace':'neurons')
    refresh()
    document.fonts.ready.then(request)
  }
  function leave(){
    if(!active)return
    active=false;stop();drag=null;hover=null
    rail.insertBefore(controls,rail.querySelector('.buttons'))
    $('#sample').href='/samples/'
    cancelAnimationFrame(scheduled);scheduled=0
  }
  return {enter,leave,refresh}
})()

// One site per scalar activation. Parameters and flat indexes follow network.js (HWC).
const TraceGraph=(()=>{
  const sizes=[64,512,768,192,256,64,10]
  const labels=['Input','Conv 1','Conv 2','Max pool','Conv 3','Dense','Logits']
  const hwc=[[8,8,1],[8,8,8],[8,8,12],[4,4,12],[4,4,16],[8,8,1],[10,1,1]]
  // For each candidate in a 2x2 pool, measure the part of the straight segment
  // between input activations on which its affine interpolation attains the max.
  function poolShares(x,y){
    return x.map((a,i)=>{
      let lo=0,hi=1,ties=1
      for(let j=0;j<x.length;j++){
        if(j===i)continue
        const start=a-x[j],end=y[i]-y[j]
        if(start===0&&end===0){ties++;continue}
        if(start<=0&&end<=0)return 0
        if(start<0)lo=Math.max(lo,start/(start-end))
        if(end<0)hi=Math.min(hi,start/(start-end))
      }
      return Math.max(0,hi-lo)/ties
    })
  }
  function connect(){
    const layers=sizes.map((n,l)=>Array.from({length:n},(_,i)=>{
      const [h,w,c]=hwc[l]
      return {i,l,row:Math.floor(i/(w*c)),col:Math.floor(i/c)%w,ch:i%c,incoming:[],outgoing:[]}
    }))
    const groups=layers.map(()=>[])
    function edge(l,i,j,w){
      const from=layers[l-1][i],to=layers[l][j],e={from,to,w,coef:0,term:0,local:0,trace:0}
      from.outgoing.push(e);to.incoming.push(e);groups[l].push(e)
    }
    for(const [k,l] of [1,2,4,5,6].entries()){
      const h=l>=5?1:hwc[l][0],c=l>=5?sizes[l-1]:hwc[l-1][2],m=l>=5?sizes[l]:hwc[l][2]
      for(let i=0;i<h*h;i++)for(let t=0;t<(h===1?1:9);t++){
        const y=h===1?0:Math.floor(i/h)+Math.floor(t/3)-1,x=h===1?0:i%h+t%3-1
        if(y<0||x<0||y>=h||x>=h)continue
        for(let z=0;z<c;z++)for(let j=0;j<m;j++){
          edge(l,(y*h+x)*c+z,i*m+j,params[2*k][(t*c+z)*m+j])
        }
      }
    }
    for(const n of layers[3]){
      const start=(n.row*2*8+2*n.col)*12+n.ch
      for(const k of [0,12,96,108])edge(3,start+k,n.i,null)
    }
    // ReLU rescale uses the fraction of the pre-activation segment above zero.
    function setPair(x,y,clean,pert){
      const left=[x,...clean.acts],right=[y,...pert.acts]
      for(const layer of layers)for(const n of layer){
        const {l,i}=n
        n.a=left[l][i];n.b=right[l][i];n.delta=n.b-n.a
        n.gate=1;n.pre=null;n.best=null;n.bestTerm=l?0:n.delta
        if(l&&l!==3){
          const p=clean.pre[l-1][i],q=pert.pre[l-1][i]
          n.pre=q-p
          if(l!==6)n.gate=p===q?+(p>0):n.delta/n.pre
        }
        n.bias=l&&l!==3?params[[null,1,3,null,5,7,9][l]][l>=5?i:n.ch]:0
        const shares=l===3?poolShares(n.incoming.map(e=>e.from.a),n.incoming.map(e=>e.from.b)):null
        // Raw forward-pass terms. Split ties among max-pool winners as in network.js.
        const tiesA=shares?n.incoming.filter(e=>e.from.a===n.a).length:0
        const tiesB=shares?n.incoming.filter(e=>e.from.b===n.b).length:0
        for(const [j,e] of n.incoming.entries()){
          e.a=shares?(e.from.a===n.a?n.a/tiesA:0):e.from.a*e.w
          e.b=shares?(e.from.b===n.b?n.b/tiesB:0):e.from.b*e.w
          const w=shares?shares[j]:e.w
          e.term=e.from.delta*w
          e.coef=w*n.gate
          e.local=e.term*n.gate
          const part=e.from.bestTerm*e.coef
          if(Math.abs(part)>Math.abs(n.bestTerm)){n.bestTerm=part;n.best=e}
        }
      }
    }
    function trace(index){
      const target=layers[6][index]
      for(const layer of layers)for(const n of layer)n.mult=0
      target.mult=1
      for(let l=6;l>0;l--)for(const e of groups[l]){
        e.from.mult+=e.to.mult*e.coef
        e.trace=e.local*e.to.mult
      }
      for(const layer of layers)for(const n of layer)n.trace=n.mult*n.delta
      const path=[]
      if(target.best)for(let n=target;n;n=n.best?.from)path.unshift(n)
      return {target,path}
    }
    return {layers,groups,setPair,trace}
  }
  return {sizes,labels,hwc,connect,poolShares}
})()

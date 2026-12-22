/* Dedicated WebSocket transport, no HTTP polling fallback. */
class Events{
 constructor(){this.listeners=new Map()}
 on(k,f){if(!this.listeners.has(k))this.listeners.set(k,[]);this.listeners.get(k).push(f);return this}
 emit(k,v){for(const f of this.listeners.get(k)||[])f(v)}
}
class SocketLink extends Events{
 constructor(peer,remote){super();this.peer=peer;this.remote=remote;this.open=false}
 send(data){if(this.open)this.peer.write({id:this.remote,data})}
 drop(){if(this.open){this.open=false;this.emit('close')}}
}
class TrialPeer extends Events{
 constructor(code){
  super();this.host=!!code;this.code=code;this.links=new Map();this.ready=false
  this.started=Date.now();this.lastGood=this.started
  if(code)queueMicrotask(()=>this.dial())
 }
 connect(code){this.code=code;this.client=new SocketLink(this,'host');this.dial();return this.client}
 write(value){
  if(this.ws?.readyState!==1)return
  if(this.ws.bufferedAmount>1048576){this.ws.close(4001,'Slow connection');return}
  this.ws.send(JSON.stringify(value))
 }
 dial(){
  if(this.destroyed)return
  const ws=this.ws=new WebSocket('wss://matho-live.scrivix.us/clueone-trial/ws/?code='+this.code+'&role='+(this.host?'host':'player'))
  this.lastContact=Date.now()
  this.timer=setInterval(()=>{
   if(this.destroyed||ws!==this.ws)return
   if(Date.now()-this.lastContact>45000){ws.close(4001,'No response');return}
   if(ws.readyState===1)ws.send('ping')
  },15000)
  ws.onmessage=e=>{
   if(this.destroyed||ws!==this.ws)return
   this.lastGood=this.lastContact=Date.now()
   if(e.data==='pong')return
   const m=JSON.parse(e.data)
   if(m.event==='ready'){
    this.ready=this.wasReady=true
    if(this.host)this.emit('open')
    else{this.client.open=true;this.client.emit('open')}
   }else if(this.host){
    if(m.event==='join'){
     const link=new SocketLink(this,m.id);link.open=true;this.links.set(m.id,link);this.emit('connection',link)
    }else if(m.event==='left'){this.links.get(m.id)?.drop();this.links.delete(m.id)}
    else if(m.data)this.links.get(m.id)?.emit('data',m.data)
   }else if(m.data)this.client.emit('data',m.data)
  }
  ws.onclose=e=>{
   if(this.destroyed||this.ws!==ws)return
   clearInterval(this.timer);this.ready=false
   for(const link of this.links.values())link.drop()
   this.links.clear()
   if(this.host){
    if(this.wasReady){
     if(e.code===4011||Date.now()-this.lastGood>120000)return this.emit('expired')
     this.emit('disconnected')
     this.retry=setTimeout(()=>this.dial(),3000)
    }else this.emit('error',Error(e.code===4009?'Already owned':'Cannot open trial. Check sign-in and WebSocket access.'))
   }else if(this.client.open)this.client.drop()
   else this.client.emit('error',Object.assign(Error('Trial room unavailable. Check the code or school network.'),{status:404}))
  }
 }
 destroy(){
  this.destroyed=true;clearInterval(this.timer);clearTimeout(this.retry)
  if(this.host&&this.ready)this.write({event:'end'})
  this.ws?.close();this.ready=false
 }
}

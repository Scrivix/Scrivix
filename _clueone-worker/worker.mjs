// Standalone ClueOne trial. Only a narrow WebSocket path belongs to this Worker.
const origin='https://scrivix.us'
const reject=(status)=>new Response(null,{status})
export default {
 async fetch(req,env){
  const url=new URL(req.url)
  if(url.pathname!=='/clueone-trial/ws/'||req.method!=='GET')return reject(404)
  if(req.headers.get('Origin')!==origin)return reject(403)
  if(req.headers.get('Upgrade')?.toLowerCase()!=='websocket')return reject(426)
  const code=url.searchParams.get('code'),role=url.searchParams.get('role')
  if(!/^\d{4}$/.test(code)||!['host','player'].includes(role))return reject(400)
  if(role==='host'){
   const cookie=req.headers.get('Cookie')
   if(!cookie)return reject(401)
   // Service binding, never an arbitrary URL. Do not forward identity to the room.
   const auth=await env.MATHO.fetch(new Request('https://matho-live.scrivix.us/v1/auth/me',{headers:{Cookie:cookie,Origin:origin}}))
   if(!auth.ok||(await auth.json()).user?.role!=='owner')return reject(403)
  }
  const room=env.ROOMS.get(env.ROOMS.idFromName('trial-'+code))
  return room.fetch(new Request('https://room/'+role,{headers:{Upgrade:'websocket'}}))
 }
}
export class Room{
 constructor(ctx){
  this.ctx=ctx
  ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'))
 }
 sockets(tag){return this.ctx.getWebSockets(tag).filter(s=>s.readyState===1)}
 host(){return this.sockets('host')[0]}
 send(s,data){try{s.send(JSON.stringify(data))}catch{s.close(4001,'Retry')}}
 async fetch(req){
  const host=new URL(req.url).pathname==='/host'
  const pair=new WebSocketPair(),s=pair[1]
  const response=new Response(null,{status:101,webSocket:pair[0]})
  const id=crypto.randomUUID()
  if(host){
   // A new host may not adopt players left over from a different room.
   if(this.host()||this.sockets('player').length){
    this.ctx.acceptWebSocket(s,['reject']);s.close(4009,'Already owned');return response
   }
   this.ctx.acceptWebSocket(s,['host'])
   s.serializeAttachment({host:true,id})
   await this.ctx.storage.setAlarm(Date.now()+2*3600000)
  }else{
   if(!this.host()||this.sockets('player').length>=40){
    this.ctx.acceptWebSocket(s,['reject']);s.close(4004,'Room missing or full');return response
   }
   this.ctx.acceptWebSocket(s,['player',id])
   s.serializeAttachment({host:false,id})
   this.send(this.host(),{event:'join',id})
  }
  this.send(s,{event:'ready'})
  return response
 }
 webSocketMessage(s,text){
  const info=s.deserializeAttachment()
  if(!info||typeof text!=='string'||text.length>(info.host?65536:2048))return s.close(1008,'Invalid message')
  let msg
  try{msg=JSON.parse(text)}catch{return s.close(1008,'Invalid JSON')}
  if(info.host){
   if(s!==this.host())return
   if(msg?.event==='end')return this.end()
   if(typeof msg?.id!=='string'||!/^[-a-f0-9]{36}$/.test(msg.id))return
   const dest=this.sockets(msg.id)[0]
   if(dest&&msg.data)this.send(dest,{data:msg.data})
  }else{
   const owner=this.host()
   if(!owner)return s.close(4010,'Host offline')
   if(msg?.data?.type==='clueone')this.send(owner,{id:info.id,data:msg.data})
  }
 }
 webSocketClose(s,code,reason,clean){
  try{s.close(1000,"Closed")}catch{}
  const info=s.deserializeAttachment()
  if(!info)return
  if(info.host){
   if(!this.host())this.end()
  }else if(this.host())this.send(this.host(),{event:'left',id:info.id})
 }
 webSocketError(s){try{s.close(4001,'Connection lost')}finally{this.webSocketClose(s)}}
 end(){
  for(const p of this.sockets('player'))p.close(4010,'Host offline')
  for(const h of this.sockets('host'))h.close(4011,'Room closed')
 }
 alarm(){this.end()}
}

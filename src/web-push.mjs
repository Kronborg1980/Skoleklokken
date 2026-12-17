const encoder=new TextEncoder();
const concat=(...arrays)=>{const out=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0));let i=0;for(const a of arrays){out.set(a,i);i+=a.length;}return out;};
export const base64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const decode64=text=>Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
async function hkdf(secret,salt,info,size){
 const key=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveBits']);
 return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,size*8));
}
export async function createVapidKeys(){
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 return {publicKey:base64url(await crypto.subtle.exportKey('raw',pair.publicKey)),privateKey:await crypto.subtle.exportKey('jwk',pair.privateKey)};
}
export function validateSubscription(value){
 if(!value||typeof value.endpoint!=='string'||value.endpoint.length>4096)throw Error('Ugyldig enhedstilmelding.');
 const url=new URL(value.endpoint);
 const host=url.hostname;
 const allowed=host==='fcm.googleapis.com'||host==='web.push.apple.com'||host==='updates.push.services.mozilla.com'||host.endsWith('.push.services.mozilla.com')||host.endsWith('.notify.windows.com');
 if(url.protocol!=='https:'||url.username||url.password||url.port||!allowed)throw Error('Denne browsers beskedtjeneste understøttes ikke. Brug Safari, Chrome, Edge eller Firefox.');
 let p256dh,auth;try{p256dh=decode64(value.keys.p256dh);auth=decode64(value.keys.auth);}catch(_){throw Error('Enhedens pushnøgler mangler.');}
 if(p256dh.length!==65||p256dh[0]!==4||auth.length!==16)throw Error('Enhedens pushnøgler er ugyldige.');
 return {endpoint:url.href,keys:{p256dh:base64url(p256dh),auth:base64url(auth)}};
}
export async function encryptPush(subscription,payload){
 const peer=decode64(subscription.keys.p256dh),auth=decode64(subscription.keys.auth);
 const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
 const server=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
 const publicKey=await crypto.subtle.importKey('raw',peer,{name:'ECDH',namedCurve:'P-256'},false,[]);
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:publicKey},pair.privateKey,256));
 const ikm=await hkdf(shared,auth,concat(encoder.encode('WebPush: info\0'),peer,server),32);
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const cek=await hkdf(ikm,salt,encoder.encode('Content-Encoding: aes128gcm\0'),16);
 const nonce=await hkdf(ikm,salt,encoder.encode('Content-Encoding: nonce\0'),12);
 const clear=concat(encoder.encode(JSON.stringify(payload)),new Uint8Array([2]));
 if(clear.length+16>4096)throw Error('Beskeden er for lang.');
 const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},key,clear));
 const header=new Uint8Array(21);header.set(salt);new DataView(header.buffer).setUint32(16,4096);header[20]=server.length;
 return concat(header,server,encrypted);
}
export async function sendWebPush(subscription,keys,payload,fetcher=fetch){
 let url,jwt,body,signature;
 try{
 url=new URL(subscription.endpoint);
 jwt=base64url(encoder.encode(JSON.stringify({typ:'JWT',alg:'ES256'})))+'.'+base64url(encoder.encode(JSON.stringify({aud:url.origin,exp:Math.floor(Date.now()/1000)+3600,sub:'https://kronborg1980.github.io'})));
 const signer=await crypto.subtle.importKey('jwk',keys.privateKey,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},signer,encoder.encode(jwt));
 body=await encryptPush(subscription,payload);
 }catch(_){return {state:'failed',detail:'Enhedens pushnøgler er ugyldige. Fjern og tilmeld enheden igen.'};}
 const started=Date.now();
 try{
  // Workers reject redirect:'error' before sending any request. Inspect 3xx
  // explicitly so authorization is never forwarded to a redirected host.
  const r=await fetcher(subscription.endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),body,
   headers:{Authorization:'vapid t='+jwt+'.'+base64url(signature)+', k='+keys.publicKey,'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:'604800',Urgency:'high'}});
  // Release every response body: Workers have a small simultaneous-connection
  // limit, including responses whose bodies have not been consumed/cancelled.
  try{await r.body?.cancel();}catch(_){}
  const state=r.ok?'accepted':r.status===404||r.status===410?'expired':'failed';
  const detail=r.ok?'Beskedtjenesten har accepteret afsendelsen. Telefonens visning er endnu ikke bekræftet.':state==='expired'?'Tilmeldingen er udløbet. Tilmeld enheden igen.':r.status>=300&&r.status<400?'Beskedtjenesten omdirigerede forespørgslen (HTTP '+r.status+'). Afsendelsen er ikke bekræftet.':'Beskedtjenesten afviste afsendelsen (HTTP '+r.status+').';
  return {state,detail,httpStatus:r.status,provider:url.hostname,durationMs:Date.now()-started};
 }catch(error){
  const timeout=['TimeoutError','AbortError'].includes(error?.name);
  return {state:'uncertain',code:timeout?'push_timeout':'push_network_error',provider:url.hostname,durationMs:Date.now()-started,detail:timeout?'Beskedtjenesten svarede ikke inden for 20 sekunder. Leveringen er ikke bekræftet.':'Netværksforbindelsen til beskedtjenesten fejlede. Leveringen er ikke bekræftet.'};
 }
}

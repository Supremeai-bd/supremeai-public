/**
 * Shared HTML/JSON/cookie formatting and srcdoc runtime shim builder used by both
 * the Express `/api/workspace/browser-proxy` route (`server.ts`) and the Cloudflare
 * Pages Edge Function (`functions/api/workspace/browser-proxy.ts`).
 */

export function extractCapturedCookieHeader(headers: Headers): string {
  const hWithGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  const rawList: string[] =
    typeof hWithGetSetCookie.getSetCookie === 'function'
      ? hWithGetSetCookie.getSetCookie()
      : headers.get('set-cookie')
        ? [headers.get('set-cookie') as string]
        : [];
  const pairs: string[] = [];
  for (const raw of rawList) {
    const firstSegment = raw.split(';')[0]?.trim();
    if (firstSegment && firstSegment.includes('=')) {
      pairs.push(firstSegment);
    }
  }
  return pairs.join('; ');
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const BASIC_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  nbsp: ' ',
};

/**
 * Single-pass decode so `&amp;lt;` becomes the literal text `&lt;` — decoding
 * `&amp;` first and then `&lt;` would double-unescape it into `<`.
 */
export function decodeBasicEntities(value: string): string {
  return value
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, name: string) => BASIC_ENTITIES[name])
    .trim();
}

/**
 * Removes every tag, repeating until stable so nested fragments such as
 * `<<b>script>` cannot reassemble into a tag, then drops any stray `<` / `>`.
 */
export function stripHtmlTags(value: string, replacement = ''): string {
  let previous: string;
  let current = value;
  do {
    previous = current;
    current = current.replace(/<[^<>]*>/g, replacement);
  } while (current !== previous);
  return current.replace(/[<>]/g, replacement);
}

/** Only http(s) links are offered to the user (blocks javascript:, data:, vbscript:, …). */
export function isSafeNavigableHref(href: string): boolean {
  try {
    const { protocol } = new URL(href);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildJsonViewerHtml(prettyJson: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{background:#090d16;color:#a5f3fc;font-family:ui-monospace,monospace;padding:20px;font-size:13px;line-height:1.6;}pre{white-space:pre-wrap;word-break:break-word;}</style></head><body><pre>${escapeHtmlText(prettyJson)}</pre></body></html>`;
}

export function buildTextViewerHtml(rawBody: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{background:#090d16;color:#e2e8f0;font-family:ui-monospace,monospace;padding:20px;font-size:13px;line-height:1.6;}pre{white-space:pre-wrap;word-break:break-word;}</style></head><body><pre>${escapeHtmlText(rawBody.slice(0, 120000))}</pre></body></html>`;
}

// বাংলা মন্তব্য: প্যারেন্ট অরিজিন ভ্যালিডেশন — কেবল বৈধ http(s) অরিজিন হলে তা postMessage targetOrigin হিসেবে ব্যবহৃত হবে
export function normalizeProxyParentOrigin(rawOrigin?: string | null): string {
  const candidate = String(rawOrigin || '').trim();
  if (!candidate || candidate === 'null' || candidate === '*') return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // Ignore malformed origin
  }
  return '';
}

/**
 * বাংলা মন্তব্য (#1841): srcdoc opaque-origin iframe-এ `new EventSource(...)` নেটিভভাবে
 * ব্যর্থ — তাই host streaming proxy (`mode=sse`) দিয়ে spec-সামঞ্জস্য SSE emulation।
 * এই installer স্ট্রিং হেড-ইনজেক্টেও বসে এবং vitest-এও eval করা হয় — একক সত্য উৎস।
 * (প্রত্যাবর্তন: reconnect, Last-Event-ID, retry:, named events, \r\n|\r|\n লাইন-এন্ডিং।)
 */
export function buildEventSourceShimJs(): string {
  return (
    '(function(window, postToHost){' +
    'var CONNECTING=0,OPEN=1,CLOSED=2;' +
    'function ProxyEventSource(url){' +
    'var resolved;' +
    'try{resolved=new URL(String(url),document.baseURI).toString();}catch(_e){throw new SyntaxError("Invalid EventSource URL");}' +
    'this.url=resolved;this.withCredentials=false;this.readyState=CONNECTING;' +
    'this.onopen=null;this.onmessage=null;this.onerror=null;' +
    'this._listeners={};this._lastEventId="";this._retryMs=3000;this._closed=false;' +
    'this._origin="";try{this._origin=new URL(resolved).origin;}catch(_e){}' +
    'this._requestId="sse_"+Date.now()+"_"+Math.floor(Math.random()*1000000);' +
    'this._buffer="";this._openFired=false;this._reconnectTimer=null;' +
    'var self=this;' +
    'this._onHostMessage=function(ev){' +
    'var d=ev&&ev.data;' +
    'if(!d||d.channel!=="supremeai-browser-host"||d.requestId!==self._requestId)return;' +
    'if(d.type==="proxy-stream-chunk"){self._handleChunk(d.chunk);}' +
    'else if(d.type==="proxy-stream-end"){self._handleEnd();}' +
    'else if(d.type==="proxy-stream-error"){self._handleError(d.error||"stream error");}' +
    '};' +
    'window.addEventListener("message",this._onHostMessage);' +
    'this._connect();' +
    '}' +
    'ProxyEventSource.CONNECTING=0;ProxyEventSource.OPEN=1;ProxyEventSource.CLOSED=2;' +
    'ProxyEventSource.prototype.CONNECTING=0;ProxyEventSource.prototype.OPEN=1;ProxyEventSource.prototype.CLOSED=2;' +
    'ProxyEventSource.prototype.addEventListener=function(type,cb){if(!this._listeners[type])this._listeners[type]=[];this._listeners[type].push(cb);};' +
    'ProxyEventSource.prototype.removeEventListener=function(type,cb){var l=this._listeners[type];if(!l)return;this._listeners[type]=l.filter(function(f){return f!==cb;});};' +
    'ProxyEventSource.prototype._emit=function(type,data,extra){' +
    'var ev={type:type,target:this,currentTarget:this,data:data===undefined?null:data,lastEventId:this._lastEventId,origin:this._origin};' +
    'if(extra&&extra.lastEventId!==undefined)ev.lastEventId=extra.lastEventId;' +
    'var prop=this["on"+type];' +
    'if(typeof prop==="function"){try{prop.call(this,ev);}catch(_e){}}' +
    'var list=this._listeners[type]||[];' +
    'for(var i=0;i<list.length;i++){try{list[i].call(this,ev);}catch(_e){}}' +
    '};' +
    'ProxyEventSource.prototype._handleChunk=function(chunk){' +
    'if(this._closed)return;' +
    'if(!this._openFired){this._openFired=true;this.readyState=OPEN;this._emit("open");}' +
    'this._buffer+=String(chunk==null?"":chunk);' +
    'var lines=this._buffer.split(/\\r\\n|\\r|\\n/);' +
    'this._buffer=lines.pop();' +
    'var eventName="",dataLines=[],pendingId=undefined,pendingRetry=null;' +
    'for(var i=0;i<lines.length;i++){' +
    'var line=lines[i];' +
    'if(line===""){' +
    'if(pendingId!==undefined){this._lastEventId=pendingId;}' +
    'if(pendingRetry!==null&&!isNaN(pendingRetry)){this._retryMs=pendingRetry;}' +
    'if(dataLines.length){this._emit(eventName||"message",dataLines.join("\\n"));}else if(eventName){this._emit(eventName,"");}' +
    'eventName="";dataLines=[];pendingId=undefined;pendingRetry=null;' +
    'continue;}' +
    'if(line.charAt(0)===":")continue;' +
    'var colonIdx=line.indexOf(":");' +
    'var field=colonIdx===-1?line:line.slice(0,colonIdx);' +
    'var value=colonIdx===-1?"":line.slice(colonIdx+1);' +
    'if(value.charAt(0)===" ")value=value.slice(1);' +
    'if(field==="event")eventName=value;' +
    'else if(field==="data")dataLines.push(value);' +
    'else if(field==="id")pendingId=value;' +
    'else if(field==="retry"){var n=parseInt(value,10);if(!isNaN(n))pendingRetry=n;}' +
    '}' +
    '};' +
    'ProxyEventSource.prototype._handleEnd=function(){' +
    'if(this._closed)return;' +
    'if(this._reconnectTimer){clearTimeout(this._reconnectTimer);this._reconnectTimer=null;}' +
    'this.readyState=CONNECTING;this._buffer="";this._openFired=false;' +
    'var self=this;' +
    'this._reconnectTimer=setTimeout(function(){if(!self._closed)self._connect();},this._retryMs);' +
    '};' +
    'ProxyEventSource.prototype._handleError=function(msg){' +
    'if(this._closed)return;' +
    'if(this._reconnectTimer){clearTimeout(this._reconnectTimer);this._reconnectTimer=null;}' +
    'this.readyState=CLOSED;this._emit("error");' +
    'try{if(window.console&&window.console.warn)window.console.warn("SupremeAI proxied EventSource error: "+String(msg||"")); }catch(_e){}' +
    '};' +
    'ProxyEventSource.prototype._connect=function(){' +
    'if(this._closed)return;' +
    'this._requestId="sse_"+Date.now()+"_"+Math.floor(Math.random()*1000000);' +
    'this._buffer="";this._openFired=false;' +
    'var headers={"Accept":"text/event-stream"};' +
    'if(this._lastEventId){headers["Last-Event-ID"]=this._lastEventId;}' +
    'postToHost({channel:"supremeai-browser",type:"proxy-stream",requestId:this._requestId,url:this.url,headers:headers});' +
    '};' +
    'ProxyEventSource.prototype.close=function(){' +
    'this._closed=true;this.readyState=CLOSED;' +
    'try{postToHost({channel:"supremeai-browser",type:"proxy-stream-abort",requestId:this._requestId});}catch(_e){}' +
    'if(this._reconnectTimer){clearTimeout(this._reconnectTimer);this._reconnectTimer=null;}' +
    'window.removeEventListener("message",this._onHostMessage);' +
    '};' +
    'window.EventSource=ProxyEventSource;' +
    '})'
  );
}

/**
 * বাংলা মন্তব্য (#1841): opaque origin-এ `indexedDB.open()` SecurityError ছোড়ে —
 * তাই প্রোব-ভিত্তিক memory-backed IDB subset ফলব্যাক (open/deleteDatabase,
 * createObjectStore/deleteObjectStore, put/add/get/getAll/getAllKeys/delete/clear/count,
 * সাধারণ single-field index, autoIncrement)। নেটিভ IDB কাজ করলে shim বসে না।
 * সীমা (সৎ সাবসেট): cursor, multi-entry/compound index, structured-clone আদর্শ নয় —
 * সব মেমোরি-ভিত্তিক, iframe নেভিগেট করলে মুছে যায় (localStorage ফলব্যাকের মতোই)।
 */
export function buildIndexedDbShimJs(): string {
  return (
    '(function(window){' +
    'var nativeFactory=window.indexedDB;' +
    'if(!nativeFactory||typeof nativeFactory.open!=="function")return;' +
    'var broken=true;' +
    'try{var probe=nativeFactory.open("__sai_idb_probe__");if(probe){broken=false;probe.onsuccess=function(){try{probe.result.close();}catch(_e){}};probe.onerror=function(){};}}catch(_e){broken=true;}' +
    'if(!broken)return;' +
    'var DBS=Object.create(null);' +
    'function MemRequest(){this.readyState="pending";this.result=undefined;this.error=null;this.onsuccess=null;this.onerror=null;this.onupgradeneeded=null;this.transaction=null;}' +
    'MemRequest.prototype._done=function(result){var rq=this;setTimeout(function(){rq.readyState="done";rq.result=result;if(typeof rq.onsuccess==="function")rq.onsuccess({target:rq});},0);return rq;};' +
    'MemRequest.prototype._fail=function(err){var rq=this;setTimeout(function(){rq.readyState="done";rq.error=err;if(typeof rq.onerror==="function")rq.onerror({target:rq});},0);return rq;};' +
    'function keyString(k){try{return JSON.stringify(k);}catch(_e){return String(k);}}' +
    'function makeStore(db,name){' +
    'var rec=db.stores[name];if(!rec)throw new Error("NotFoundError: object store not found");' +
    'var store={name:name,keyPath:rec.keyPath||null,autoIncrement:!!rec.autoIncrement,indexNames:makeNameList(Object.keys(rec.indexes||{})),transaction:null};' +
    'store._resolveKey=function(value,key){' +
    'if(key!==undefined&&key!==null)return key;' +
    'if(rec.keyPath){var v=value;if(v&&typeof v==="object"&&rec.keyPath in v)return v[rec.keyPath];throw new Error("DataError: keyPath value missing");}' +
    'if(rec.autoIncrement){rec._ai=(rec._ai||0)+1;return rec._ai;}' +
    'throw new Error("DataError: no key supplied and store has no keyPath");};' +
    'store.put=function(value,key){try{var k=this._resolveKey(value,key);var ks=keyString(k);rec.map[ks]={key:k,value:value};rec.order=rec.order.filter(function(x){return x!==ks;});rec.order.push(ks);return reqDone(this,k);}catch(e){return reqFail(this,e);}};' +
    'store.add=function(value,key){try{var k=this._resolveKey(value,key);var ks=keyString(k);if(Object.prototype.hasOwnProperty.call(rec.map,ks))throw new Error("ConstraintError: key already exists");rec.map[ks]={key:k,value:value};rec.order.push(ks);return reqDone(this,k);}catch(e){return reqFail(this,e);}};' +
    'store.get=function(key){try{var rec2=rec.map[keyString(key)];return reqDone(this,rec2?rec2.value:undefined);}catch(e){return reqFail(this,e);}};' +
    'store.getAll=function(queryArg){var out=[];for(var i=0;i<rec.order.length;i++){out.push(rec.map[rec.order[i]].value);}return reqDone(this,out);};' +
    'store.getAllKeys=function(){var out=[];for(var i=0;i<rec.order.length;i++){out.push(rec.map[rec.order[i]].key);}return reqDone(this,out);};' +
    'store.delete=function(key){try{var ks=keyString(key);delete rec.map[ks];rec.order=rec.order.filter(function(x){return x!==ks;});return reqDone(this,undefined);}catch(e){return reqFail(this,e);}};' +
    'store.clear=function(){rec.map=Object.create(null);rec.order=[];return reqDone(this,undefined);};' +
    'store.count=function(){return reqDone(this,rec.order.length);};' +
    'store.createIndex=function(idxName,keyPath){rec.indexes=rec.indexes||{};rec.indexes[idxName]={name:idxName,keyPath:keyPath,records:rec};return makeIndex(rec,idxName);};' +
    'store.index=function(idxName){var idx=rec.indexes&&rec.indexes[idxName];if(!idx)throw new Error("NotFoundError: index not found");return makeIndex(rec,idxName);};' +
    'return store;}' +
    'function makeIndex(rec,idxName){var idx=rec.indexes[idxName];' +
    'var index={name:idxName,keyPath:idx.keyPath,objectStore:null,isUnique:false,multiEntry:false};' +
    'index.get=function(k){var out=undefined;for(var i=0;i<rec.order.length;i++){var v=rec.map[rec.order[i]].value;if(v&&typeof v==="object"&&v[idx.keyPath]===k){out=v;break;}}return reqDone(index,out);};' +
    'index.getAll=function(){var out=[];for(var i=0;i<rec.order.length;i++){var v=rec.map[rec.order[i]].value;if(v&&typeof v==="object"&&idx.keyPath in v)out.push(v);}return reqDone(index,out);};' +
    'index.getAllKeys=function(){var out=[];for(var i=0;i<rec.order.length;i++){var v=rec.map[rec.order[i]].value;if(v&&typeof v==="object"&&idx.keyPath in v)out.push(v[idx.keyPath]);}return reqDone(index,out);};' +
    'index.count=function(){return index.getAll();};' +
    'return index;}' +
    'function reqDone(store,result){var rq=new MemRequest();rq._done(result);return rq;}' +
    'function reqFail(store,err){var rq=new MemRequest();rq._fail(err);return rq;}' +
    'function makeNameList(names){var arr=names.slice?names.slice():names;arr.item=function(i){return arr[i]||null;};arr.contains=function(n){return arr.indexOf(n)!==-1;};return arr;}' +
    'function makeDb(db){' +
    'var theDb={name:db.name,version:db.version,objectStoreNames:makeNameList(db.objectStoreNames.slice(0)),onversionchange:null};' +
    'theDb.createObjectStore=function(name,options){options=options||{};if(db.stores[name])throw new Error("InvalidStateError: store exists");db.stores[name]={name:name,keyPath:options.keyPath||null,autoIncrement:!!options.autoIncrement,map:Object.create(null),order:[],indexes:{}};if(db.objectStoreNames.indexOf(name)===-1)db.objectStoreNames.push(name);theDb.objectStoreNames=makeNameList(db.objectStoreNames.slice(0));return makeStore(db,name);};' +
    'theDb.deleteObjectStore=function(name){delete db.stores[name];db.objectStoreNames=db.objectStoreNames.filter(function(n){return n!==name;});theDb.objectStoreNames=makeNameList(db.objectStoreNames.slice(0));};' +
    'theDb.transaction=function(storeNames,mode){if(typeof storeNames==="string")storeNames=[storeNames];var tx={mode:mode||"readonly",objectStoreNames:makeNameList((storeNames||[]).slice(0)),oncomplete:null,onerror:null,onabort:null};' +
    'tx.objectStore=function(name){var st=makeStore(db,name);st.transaction=tx;return st;};' +
    'tx.abort=function(){};' +
    'setTimeout(function(){if(typeof tx.oncomplete==="function")tx.oncomplete({target:tx});},0);' +
    'return tx;};' +
    'theDb.close=function(){};' +
    'return theDb;}' +
    'var shim={_supremeAiMemoryFallback:true};' +
    'shim.open=function(name,version){' +
    'var req=new MemRequest();' +
    'setTimeout(function(){' +
    'try{' +
    'var db=DBS[name];var prev=db?db.version:0;' +
    'var v=version===undefined?(db?db.version:1):Math.max(1,Math.floor(Number(version)||1));' +
    'if(!db){db=DBS[name]={name:name,version:v,_prevVersion:0,stores:Object.create(null),objectStoreNames:[]};}' +
    'else if(v>db.version){db._prevVersion=db.version;db.version=v;}' +
    'req.readyState="done";req.result=makeDb(db);req.transaction={objectStore:function(n){return makeStore(db,n);}};' +
    'if(v>prev&&typeof req.onupgradeneeded==="function"){req.onupgradeneeded({target:req,oldVersion:prev,newVersion:v,transaction:req.transaction});}' +
    'if(typeof req.onsuccess==="function")req.onsuccess({target:req});' +
    '}catch(e){req._fail(e);}' +
    '},0);' +
    'return req;};' +
    'shim.deleteDatabase=function(name){' +
    'var req=new MemRequest();' +
    'setTimeout(function(){delete DBS[name];if(typeof req.onsuccess==="function")req.onsuccess({target:req});},0);' +
    'return req;};' +
    'shim.cmp=function(a,b){return a<b?-1:(a>b?1:0);};' +
    'try{Object.defineProperty(window,"indexedDB",{value:shim,configurable:true});}catch(_e){try{window.indexedDB=shim;}catch(_e2){}}' +
    '})'
  );
}

export function buildSrcdocRuntimeShims(
  finalUrl: string,
  parentOrigin?: string | null
): {
  headInject: string;
  bodyInject: string;
} {
  const safeBase = escapeHtmlAttr(finalUrl);
  const targetOriginLiteral = JSON.stringify(normalizeProxyParentOrigin(parentOrigin));
  // বাংলা মন্তব্য: postToHost হেল্পার নিশ্চিত করে যে কেবল top-level host উইন্ডোতে এবং নির্ধারিত targetOrigin-এ মেসেজ যাবে (nested 3rd-party frame লিক বন্ধ)
  const postToHostHelper =
    `var _hostOrigin=${targetOriginLiteral};` +
    `function _resolveTargetOrigin(){if(_hostOrigin)return _hostOrigin;try{if(document.referrer){var r=new URL(document.referrer).origin;if(r&&r!=='null')return r;}}catch(_){}try{if(window.location&&window.location.origin&&window.location.origin!=='null')return window.location.origin;}catch(_){}return '*';}` +
    `function postToHost(msg){try{if(window.parent!==window.top||window.parent===window)return;window.parent.postMessage(msg,_resolveTargetOrigin());}catch(_){}}`;

  const headInject =
    // বাংলা মন্তব্য (root-cause fix 2026-12-07): subresource URL-এ সেশন টোকেন (`at`)
    // থাকে — তাই Referer লিক বন্ধ করতে no-referrer; সব অ্যাসেট আমাদের নিজের
    // proxy origin-এই যায়, তৃতীয় পক্ষের কাছে টোকেন যায় না।
    `<meta name="referrer" content="no-referrer" />` +
    `<base href="${safeBase}" />` +
    `<script>(function(){` +
    postToHostHelper +
    `try{var _ls=window.localStorage;}catch(_e){` +
    `var mem=Object.create(null);var fake={getItem:function(k){return Object.prototype.hasOwnProperty.call(mem,k)?mem[k]:null;},setItem:function(k,v){mem[String(k)]=String(v);},removeItem:function(k){delete mem[String(k)];},clear:function(){mem=Object.create(null);},key:function(i){return Object.keys(mem)[i]||null;},get length(){return Object.keys(mem).length;}};` +
    `try{Object.defineProperty(window,'localStorage',{value:fake,configurable:true});}catch(_){}` +
    `try{Object.defineProperty(window,'sessionStorage',{value:fake,configurable:true});}catch(_){}` +
    `}` +
    `try{var origPush=history.pushState.bind(history);history.pushState=function(s,t,u){try{return origPush(s,t,u);}catch(_){}};}catch(_){}` +
    `try{var origReplace=history.replaceState.bind(history);history.replaceState=function(s,t,u){try{return origReplace(s,t,u);}catch(_){}};}catch(_){}` +
    `try{window.open=function(u){if(typeof u==='string'&&u){try{postToHost({channel:'supremeai-browser',type:'navigate',href:new URL(u,document.baseURI).toString()});}catch(_){}}return null;};}catch(_){}` +
    `var pendingRpc=Object.create(null);var rpcSeq=0;` +
    `window.addEventListener('message',function(ev){` +
    `if(_hostOrigin&&ev.origin&&ev.origin!==_hostOrigin)return;` +
    `var d=ev&&ev.data;if(!d||d.channel!=='supremeai-browser-host'||d.type!=='proxy-rpc-response')return;` +
    `var entry=pendingRpc[d.requestId];if(!entry)return;` +
    `delete pendingRpc[d.requestId];clearTimeout(entry.timer);` +
    `if(d.error){entry.reject(new Error(d.error));}else{entry.resolve(d);}` +
    `});` +
    `function sendProxyRpc(url,method,headers,body){` +
    `return new Promise(function(resolve,reject){` +
    `var id='rpc_'+(++rpcSeq)+'_'+Date.now();` +
    `var timer=setTimeout(function(){if(pendingRpc[id]){delete pendingRpc[id];reject(new Error('Proxy RPC timeout'));}},20000);` +
    `pendingRpc[id]={resolve:resolve,reject:reject,timer:timer};` +
    `postToHost({channel:'supremeai-browser',type:'proxy-rpc',requestId:id,url:url,method:method||'GET',headers:headers||{},body:body});` +
    `});` +
    `}` +
    `function normalizeHeadersObj(h){var out={};if(!h)return out;if(typeof Headers!=='undefined'&&h instanceof Headers){h.forEach(function(v,k){out[k]=v;});return out;}if(Array.isArray(h)){h.forEach(function(p){if(p&&p.length>=2)out[String(p[0])]=String(p[1]);});return out;}if(typeof h==='object'){Object.keys(h).forEach(function(k){out[k]=String(h[k]);});}return out;}` +
    `var origFetch=typeof window.fetch==='function'?window.fetch.bind(window):null;` +
    `window.fetch=function(input,init){` +
    `try{` +
    `var rawUrl=typeof input==='string'?input:(input&&input.url?input.url:'');` +
    `if(!rawUrl||rawUrl.startsWith('data:')||rawUrl.startsWith('blob:')||rawUrl.startsWith('about:')){return origFetch?origFetch(input,init):Promise.reject(new Error('Fetch unavailable'));}` +
    `var resolved=new URL(rawUrl,document.baseURI).toString();` +
    `var method=(init&&init.method)||(input&&typeof input==='object'&&input.method)||'GET';` +
    `var hdrs=Object.assign({},input&&typeof input==='object'&&input.headers?normalizeHeadersObj(input.headers):{},init&&init.headers?normalizeHeadersObj(init.headers):{});` +
    `var readBody=function(){` +
    `if(init&&init.body!==undefined&&init.body!==null){` +
    `if(typeof init.body==='string')return Promise.resolve(init.body);` +
    `if(typeof URLSearchParams!=='undefined'&&init.body instanceof URLSearchParams){if(!hdrs['Content-Type']&&!hdrs['content-type'])hdrs['Content-Type']='application/x-www-form-urlencoded;charset=UTF-8';return Promise.resolve(init.body.toString());}` +
    `if(typeof FormData!=='undefined'&&init.body instanceof FormData){var usp=new URLSearchParams();init.body.forEach(function(v,k){if(typeof v==='string')usp.append(k,v);});if(!hdrs['Content-Type']&&!hdrs['content-type'])hdrs['Content-Type']='application/x-www-form-urlencoded;charset=UTF-8';return Promise.resolve(usp.toString());}` +
    `try{return Promise.resolve(String(init.body));}catch(_){return Promise.resolve(undefined);}` +
    `}` +
    `if(input&&typeof input==='object'&&typeof input.clone==='function'&&method.toUpperCase()!=='GET'&&method.toUpperCase()!=='HEAD'){return input.clone().text().catch(function(){return undefined;});}` +
    `return Promise.resolve(undefined);` +
    `};` +
    `return readBody().then(function(bodyStr){` +
    `return sendProxyRpc(resolved,String(method).toUpperCase(),hdrs,bodyStr).then(function(res){` +
    `var respHeaders=new Headers(res.headers||{});` +
    `var status=typeof res.status==='number'?res.status:200;` +
    `var bodyPayload=(status===204||status===205||status===304)?null:(res.body||'');` +
    `return new Response(bodyPayload,{status:status,statusText:res.statusText||'OK',headers:respHeaders});` +
    `});` +
    `});` +
    `}catch(_){return origFetch?origFetch(input,init):Promise.reject(new Error('Fetch proxy error'));}` +
    `};` +
    `var OrigXHR=window.XMLHttpRequest;` +
    `if(OrigXHR){` +
    `var ProxyXHR=function(){` +
    `this._method='GET';this._url='';this._headers={};this._listeners={};` +
    `this.readyState=0;this.status=0;this.statusText='';this.responseText='';this.response='';this.responseURL='';this.responseType='';` +
    `this._respHeaders={};this._native=null;` +
    `};` +
    `ProxyXHR.UNSENT=0;ProxyXHR.OPENED=1;ProxyXHR.HEADERS_RECEIVED=2;ProxyXHR.LOADING=3;ProxyXHR.DONE=4;` +
    `ProxyXHR.prototype.addEventListener=function(type,cb){if(this._native){this._native.addEventListener(type,cb);return;}if(!this._listeners[type])this._listeners[type]=[];this._listeners[type].push(cb);};` +
    `ProxyXHR.prototype.removeEventListener=function(type,cb){if(this._native){this._native.removeEventListener(type,cb);return;}if(!this._listeners[type])return;this._listeners[type]=this._listeners[type].filter(function(f){return f!==cb;});};` +
    `ProxyXHR.prototype._emit=function(type){var ev={type:type,target:this,currentTarget:this};var prop=this['on'+type];if(typeof prop==='function'){try{prop.call(this,ev);}catch(_){}}var list=this._listeners[type]||[];for(var i=0;i<list.length;i++){try{list[i].call(this,ev);}catch(_){}}};` +
    `ProxyXHR.prototype.open=function(method,url,async){` +
    `var raw=String(url||'');` +
    `if(raw.startsWith('data:')||raw.startsWith('blob:')){this._native=new OrigXHR();this._native.open(method,raw,async!==false);return;}` +
    `this._method=String(method||'GET').toUpperCase();` +
    `try{this._url=new URL(raw,document.baseURI).toString();}catch(_){this._url=raw;}` +
    `this.readyState=1;this._emit('readystatechange');` +
    `};` +
    `ProxyXHR.prototype.setRequestHeader=function(k,v){if(this._native){this._native.setRequestHeader(k,v);return;}this._headers[String(k)]=String(v);};` +
    `ProxyXHR.prototype.getResponseHeader=function(k){if(this._native)return this._native.getResponseHeader(k);var target=String(k||'').toLowerCase();var keys=Object.keys(this._respHeaders);for(var i=0;i<keys.length;i++){if(keys[i].toLowerCase()===target)return this._respHeaders[keys[i]];}return null;};` +
    `ProxyXHR.prototype.getAllResponseHeaders=function(){if(this._native)return this._native.getAllResponseHeaders();return Object.keys(this._respHeaders).map(function(k){return k+': '+this._respHeaders[k];}.bind(this)).join('\\r\\n');};` +
    `ProxyXHR.prototype.abort=function(){if(this._native){this._native.abort();return;}this.readyState=0;this._emit('abort');};` +
    `ProxyXHR.prototype.send=function(body){` +
    `if(this._native){this._native.send(body);return;}` +
    `var self=this;var payload=undefined;` +
    `if(body!==undefined&&body!==null){` +
    `if(typeof body==='string')payload=body;` +
    `else if(typeof URLSearchParams!=='undefined'&&body instanceof URLSearchParams){payload=body.toString();if(!self._headers['Content-Type']&&!self._headers['content-type'])self._headers['Content-Type']='application/x-www-form-urlencoded;charset=UTF-8';}` +
    `else if(typeof FormData!=='undefined'&&body instanceof FormData){var usp=new URLSearchParams();body.forEach(function(v,k){if(typeof v==='string')usp.append(k,v);});payload=usp.toString();if(!self._headers['Content-Type']&&!self._headers['content-type'])self._headers['Content-Type']='application/x-www-form-urlencoded;charset=UTF-8';}` +
    `else{try{payload=String(body);}catch(_){}}` +
    `}` +
    `sendProxyRpc(self._url,self._method,self._headers,payload).then(function(res){` +
    `self.status=typeof res.status==='number'?res.status:200;` +
    `self.statusText=res.statusText||'OK';` +
    `self.responseURL=res.finalUrl||self._url;` +
    `self._respHeaders=res.headers||{};` +
    `var text=typeof res.body==='string'?res.body:'';` +
    `self.responseText=text;` +
    `if(self.responseType==='json'){try{self.response=JSON.parse(text);}catch(_){self.response=null;}}else{self.response=text;}` +
    `self.readyState=2;self._emit('readystatechange');` +
    `self.readyState=3;self._emit('readystatechange');` +
    `self.readyState=4;self._emit('readystatechange');self._emit('load');self._emit('loadend');` +
    `}).catch(function(){` +
    `self.status=0;self.readyState=4;self._emit('readystatechange');self._emit('error');self._emit('loadend');` +
    `});` +
    `};` +
    `window.XMLHttpRequest=ProxyXHR;` +
    `}` +
    // বাংলা মন্তব্য (#1841): SSE + IndexedDB ফলব্যাক — builder-জেনারেটেড একক-উৎস installer
    // (এই স্ট্রিংগুলো vitest-এও eval করা হয়, তাই shim আচরণ সরাসরি টেস্টেড)
    `try{(` +
    buildEventSourceShimJs() +
    `)(window, postToHost);}catch(_e){}` +
    `try{(` +
    buildIndexedDbShimJs() +
    `)(window);}catch(_e){}` +
    // বাংলা মন্তব্য (#1841): sendBeacon → proxy-rpc fire-and-forget — opaque origin-এ
    // নেটিভ beacon নীরবে ব্যর্থ হয়; proxy-করলে analytics কলও সেশন-cookie নিয়ম মানে
    `try{var _beacon=function(url,data){try{var resolved=new URL(String(url||''),document.baseURI).toString();var payload=null;var hdrs={};` +
    `if(typeof data==='string'){payload=data;}` +
    `else if(typeof URLSearchParams!=='undefined'&&data instanceof URLSearchParams){payload=data.toString();hdrs['Content-Type']='application/x-www-form-urlencoded;charset=UTF-8';}` +
    `else if(typeof FormData!=='undefined'&&data instanceof FormData){var usp=new URLSearchParams();data.forEach(function(v,k){if(typeof v==='string')usp.append(k,v);});payload=usp.toString();hdrs['Content-Type']='application/x-www-form-urlencoded;charset=UTF-8';}` +
    `else if(data&&typeof Blob!=='undefined'&&data instanceof Blob){payload='';}` +
    `else if(data&&typeof ArrayBuffer!=='undefined'&&(data instanceof ArrayBuffer||ArrayBuffer.isView(data))){payload='';hdrs['Content-Type']='application/octet-stream';}` +
    `else if(data!==undefined&&data!==null){try{payload=JSON.stringify(data);hdrs['Content-Type']='application/json';}catch(_){payload=String(data);}}` +
    `sendProxyRpc(resolved,'POST',hdrs,payload).catch(function(){});return true;}catch(_){return false;}};` +
    `try{Object.defineProperty(navigator,'sendBeacon',{value:_beacon,configurable:true});}catch(_){try{navigator.sendBeacon=_beacon;}catch(__){}}` +
    `}catch(_){}` +
    // বাংলা মন্তব্য (#1841): Worker/SharedWorker — cross-origin worker নিয়মে ব্লক হয়;
    // সৎ পথ: SecurityError ধরে host-কে জানানো (UI পরামর্শ দেখায়), আচরণ অপরিবর্তিত
    `try{if(typeof Worker==='function'){var _OW=Worker;var _PW=function(u,o){var w;try{w=new _OW(u,o);}catch(e){try{postToHost({channel:'supremeai-browser',type:'worker-unsupported',kind:'worker',href:String(u||'')});}catch(_){}throw e;}return w;};_PW.prototype=_OW.prototype;` +
    `try{Object.defineProperty(window,'Worker',{value:_PW,configurable:true});}catch(_){}}` +
    `}catch(_){}` +
    `try{if(typeof SharedWorker==='function'){var _OSW=SharedWorker;var _PSW=function(u,o){try{return new _OSW(u,o);}catch(e){try{postToHost({channel:'supremeai-browser',type:'worker-unsupported',kind:'shared',href:String(u||'')});}catch(_){}throw e;}};_PSW.prototype=_OSW.prototype;` +
    `try{Object.defineProperty(window,'SharedWorker',{value:_PSW,configurable:true});}catch(_){}}` +
    `}catch(_){}` +
    // বাংলা মন্তব্য (#1841): WebSocket fail-closed — সরাসরি WS চললে ব্যবহারকারীর আসল IP
    // টার্গেট সাইটে ফাঁস (proxy বাইপাস) এবং Studio CSP-তে যেভাবেই নীরব ব্যর্থ; তাই
    // স্পষ্ট ব্যর্থতা + host নোটিশ। সত্যিকারের WS↔WS ব্রিজ পরবর্তী issue-তে (বড় কাজ)।
    `try{var _PWS=function(u,protocols){this.url=String(u||'');this.readyState=2;this._listeners={};var self=this;setTimeout(function(){self.readyState=3;var ev={type:'error',target:self,currentTarget:self};if(typeof self.onerror==='function'){try{self.onerror(ev);}catch(_){}}var l=self._listeners['error']||[];for(var i=0;i<l.length;i++){try{l[i](ev);}catch(_){}}},0);try{if(window.console&&window.console.warn)window.console.warn('SupremeAI proxied browser: direct WebSocket blocked (IP-leak guard) — SSE/HTTP proxy path ব্যবহার করুন');}catch(_){}};` +
    `_PWS.CONNECTING=0;_PWS.OPEN=1;_PWS.CLOSING=2;_PWS.CLOSED=3;_PWS.prototype.CONNECTING=0;_PWS.prototype.OPEN=1;_PWS.prototype.CLOSING=2;_PWS.prototype.CLOSED=3;` +
    `_PWS.prototype.addEventListener=function(t,cb){(this._listeners[t]=this._listeners[t]||[]).push(cb);};` +
    `_PWS.prototype.removeEventListener=function(t,cb){this._listeners[t]=(this._listeners[t]||[]).filter(function(f){return f!==cb;});};` +
    `_PWS.prototype.send=function(){throw new Error('WebSocket unavailable in proxied browser (fail-closed IP-leak guard)');};` +
    `_PWS.prototype.close=function(){this.readyState=3;};` +
    `try{Object.defineProperty(window,'WebSocket',{value:_PWS,configurable:true});}catch(_){}}` +
    `}catch(_){}` +
    `})();</script>`;

  const bodyInject =
    `<script>(function(){` +
    postToHostHelper +
    `function findUsernameForPw(pwEl,scope){var root=scope||document;var list=root.querySelectorAll('input[autocomplete="username"],input[type="email"],input[name*="user" i],input[name*="email" i],input[name*="login" i],input[type="text"]');for(var i=0;i<list.length;i++){if(list[i]!==pwEl&&list[i].value&&list[i].value.trim())return list[i].value.trim();}return '';}` +
    `var lastEmitSig='';var lastEmitAt=0;` +
    `function emitSubmittedLogin(scope){try{var root=scope||document;var pw=root.querySelector('input[type="password"]');if(!pw||!pw.value)return;var u=findUsernameForPw(pw,root);if(!u)return;var dom='';try{dom=new URL(document.baseURI).hostname;}catch(_){}var sig=dom+'|'+u+'|'+pw.value;var now=Date.now();if(sig===lastEmitSig&&now-lastEmitAt<800)return;lastEmitSig=sig;lastEmitAt=now;postToHost({channel:'supremeai-browser',type:'login-credentials-submitted',domain:dom,username:u,password:pw.value});}catch(_){}}` +
    `document.addEventListener('click',function(ev){` +
    `var subBtn=ev.target&&ev.target.closest?ev.target.closest('button,input[type="submit"]'):null;` +
    `if(subBtn){var bf=subBtn.form||(subBtn.closest?subBtn.closest('form'):null);emitSubmittedLogin(bf||document);}` +
    `var el=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;` +
    `if(!el)return;` +
    `var href=el.getAttribute('href')||'';` +
    `if(!href||href.startsWith('#')||href.startsWith('javascript:')||href.startsWith('mailto:')||href.startsWith('tel:'))return;` +
    `ev.preventDefault();` +
    `try{` +
    `var resolvedUrl=new URL(href,document.baseURI);` +
    `if(resolvedUrl.hostname.indexOf('duckduckgo.com')!==-1&&resolvedUrl.searchParams.get('uddg')){resolvedUrl=new URL(resolvedUrl.searchParams.get('uddg'));}` +
    `postToHost({channel:'supremeai-browser',type:'navigate',href:resolvedUrl.toString()});` +
    `}catch(_){}` +
    `},true);` +
    `document.addEventListener('submit',function(ev){` +
    `var form=ev.target;if(!form)return;` +
    `emitSubmittedLogin(form);` +
    `ev.preventDefault();` +
    `var method=(form.getAttribute('method')||form.method||'get').toLowerCase();` +
    `try{` +
    `var rawAction=form.getAttribute('action')||document.baseURI;` +
    `var u=new URL(rawAction,document.baseURI);` +
    `var fd=new FormData(form);` +
    `if(method==='get'){` +
    `fd.forEach(function(v,k){if(typeof v==='string')u.searchParams.set(k,v);});` +
    `postToHost({channel:'supremeai-browser',type:'navigate',href:u.toString()});` +
    `}else{` +
    `var enc=(form.getAttribute('enctype')||'application/x-www-form-urlencoded').toLowerCase();` +
    `var usp=new URLSearchParams();fd.forEach(function(v,k){if(typeof v==='string')usp.append(k,v);});` +
    `var payload=usp.toString();var ctype='application/x-www-form-urlencoded;charset=UTF-8';` +
    `if(enc==='application/json'){var obj={};fd.forEach(function(v,k){if(typeof v==='string')obj[k]=v;});payload=JSON.stringify(obj);ctype='application/json';}` +
    `postToHost({channel:'supremeai-browser',type:'submit-form',action:u.toString(),method:method.toUpperCase(),contentType:ctype,body:payload});` +
    `}` +
    `}catch(_){}` +
    `},true);` +
    `function scanLoginForm(){try{var pw=document.querySelector('input[type="password"]');if(pw){postToHost({channel:'supremeai-browser',type:'login-form-detected',hasPassword:true});}}catch(_){}}` +
    `function emitLiveCookies(){try{if(document.cookie){postToHost({channel:'supremeai-browser',type:'cookies-captured',cookies:document.cookie});}}catch(_){}}` +
    `if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',function(){scanLoginForm();emitLiveCookies();});}else{scanLoginForm();emitLiveCookies();}` +
    `document.addEventListener('focusin',function(ev){var t=ev.target;if(!t||t.tagName!=='INPUT')return;var tp=(t.type||'text').toLowerCase();if(tp==='password'||tp==='email'||tp==='text'){scanLoginForm();}},true);` +
    `function applyAutofill(d){` +
    `if(!d||d.channel!=='supremeai-browser-host'||d.type!=='autofill-credentials')return;` +
    `try{` +
    `var setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value');` +
    `var setVal=function(el,v){if(!el||typeof v!=='string')return;if(setter&&setter.set){setter.set.call(el,v);}else{el.value=v;}el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};` +
    `var pwEl=document.querySelector('input[type="password"]');` +
    `var userEl=document.querySelector('input[autocomplete="username"],input[type="email"],input[name*="user" i],input[name*="email" i],input[name*="login" i],input[type="text"]');` +
    `var count=0;` +
    `if(userEl&&d.username){setVal(userEl,d.username);count++;}` +
    `if(pwEl&&d.password){setVal(pwEl,d.password);count++;pwEl.focus();}` +
    `postToHost({channel:'supremeai-browser',type:'autofill-applied',filledFields:count});` +
    `}catch(_){}` +
    `}` +
    `window.addEventListener('message',function(ev){` +
    `if(_hostOrigin&&ev.origin&&ev.origin!==_hostOrigin)return;` +
    `var d=ev&&ev.data;if(!d||d.channel!=='supremeai-browser-host')return;` +
    `if(d.type==='autofill-channel-init'&&ev.ports&&ev.ports[0]){` +
    `ev.ports[0].onmessage=function(pe){applyAutofill(pe&&pe.data);};return;}` +
    `applyAutofill(d);` +
    `});` +
    `})();</script>`;

  return { headInject, bodyInject };
}

// বাংলা মন্তব্য (root-cause fix 2026-12-07): sandboxed srcdoc iframe-এ ডকুমেন্ট
// opaque origin পায়। সেই অবস্থায় তৃতীয় পক্ষের CORP: same-origin সাবরিসোর্স
// (Google Fonts, gstatic, আধুনিক সাইটের CSS/JS) ব্রাউজার ব্লক করে — পেজ
// অস্টাইলড/ভাঙা দেখায়। তাই সব subresource URL আমাদের নিজের browser-proxy-এর
// asset mode-এর মধ্য দিয়ে আনা হয় (আমরা উত্তরে CORP/CSP শিথিল করে CORS খুলে
// দিই) — এটাই "বেশিরভাগ সাইট ভাঙা" সমস্যার রুট-কজ ফিক্স।
export const BROWSER_PROXY_PATH = '/api/workspace/browser-proxy';

export function buildProxyAssetUrl(absUrl: string, assetAuthQuery = ''): string {
  return `${BROWSER_PROXY_PATH}?mode=asset&url=${encodeURIComponent(absUrl)}${assetAuthQuery}`;
}

/** শুধু http(s) রিসল্ভ হলে proxy URL-এর জন্য abs দেয়; data:/javascript:/#/ইতিমধ্যে proxied → null। */
function resolveProxyableUrl(raw: string, baseUrl: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(BROWSER_PROXY_PATH)) return null;
  try {
    const abs = new URL(trimmed, baseUrl);
    if (abs.protocol === 'http:' || abs.protocol === 'https:') return abs.href;
  } catch {
    // malformed URL — অক্ষত রাখা হয়
  }
  return null;
}

const CSS_IMPORT_STRING_RE = /@import\s+(['"])([^'"]+)\1/gi;
const CSS_URL_TOKEN_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;

export function rewriteCssUrlTokens(
  cssText: string,
  cssBaseUrl: string,
  assetAuthQuery = ''
): string {
  let out = cssText.replace(CSS_IMPORT_STRING_RE, (match, quote, value) => {
    const proxied = resolveProxyableUrl(value, cssBaseUrl);
    return proxied
      ? `@import ${quote}${buildProxyAssetUrl(proxied, assetAuthQuery)}${quote}`
      : match;
  });
  out = out.replace(CSS_URL_TOKEN_RE, (match, quote, value) => {
    const proxied = resolveProxyableUrl(value, cssBaseUrl);
    return proxied ? `url(${quote}${buildProxyAssetUrl(proxied, assetAuthQuery)}${quote})` : match;
  });
  return out;
}

function rewriteSrcsetAttr(value: string, baseUrl: string, assetAuthQuery: string): string {
  return value
    .split(',')
    .map((candidate) => {
      const trimmed = candidate.trim();
      if (!trimmed) return candidate;
      const sep = trimmed.search(/\s/);
      const rawUrl = sep === -1 ? trimmed : trimmed.slice(0, sep);
      const descriptor = sep === -1 ? '' : trimmed.slice(sep);
      const proxied = resolveProxyableUrl(rawUrl, baseUrl);
      return proxied ? `${buildProxyAssetUrl(proxied, assetAuthQuery)}${descriptor}` : candidate;
    })
    .join(', ');
}

const SIMPLE_SUBRESOURCE_ATTRS = ['src', 'poster', 'data-src'] as const;
const SUBRESOURCE_TAGS = ['script', 'img', 'source', 'video', 'audio', 'track', 'input'] as const;
const LINK_REL_SUBRESOURCE_RE =
  /\brel\s*=\s*["']?(?:stylesheet|icon|preload|prefetch|manifest|apple-touch-icon|mask-icon|modulepreload)/i;

function rewriteTagAttrs(
  tagHtml: string,
  baseUrl: string,
  assetAuthQuery: string,
  attrs: readonly string[]
): string {
  let out = tagHtml;
  for (const attr of attrs) {
    const re = new RegExp(`\\b${attr}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i');
    out = out.replace(re, (match, _g, dq, sq) => {
      const value = dq !== undefined ? dq : sq;
      const proxied = resolveProxyableUrl(value, baseUrl);
      return proxied ? `${attr}="${buildProxyAssetUrl(proxied, assetAuthQuery)}"` : match;
    });
  }
  out = out.replace(/\bsrcset\s*=\s*("([^"]*)"|'([^']*)')/i, (match, _g, dq, sq) => {
    const value = dq !== undefined ? dq : sq;
    return `srcset="${rewriteSrcsetAttr(value, baseUrl, assetAuthQuery)}"`;
  });
  return out;
}

export function rewriteProxiedSubresources(
  html: string,
  finalUrl: string,
  assetAuthQuery = ''
): string {
  let out = html;
  for (const tag of SUBRESOURCE_TAGS) {
    const tagRe = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
    out = out.replace(tagRe, (m) =>
      rewriteTagAttrs(m, finalUrl, assetAuthQuery, SIMPLE_SUBRESOURCE_ATTRS)
    );
  }
  // <link>: শুধু subresource rel হলে href রিরাইট (rel="canonical" মেটাডেটা অক্ষত)।
  out = out.replace(/<link\b[^>]*>/gi, (m) =>
    LINK_REL_SUBRESOURCE_RE.test(m) ? rewriteTagAttrs(m, finalUrl, assetAuthQuery, ['href']) : m
  );
  // inline style= অ্যাট্রিবিউট ও <style> ব্লকের url()/@import — CSS টোকেন হিসেবেই রিরাইট।
  out = out.replace(/\bstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, (match, _g, dq, sq) => {
    const value = dq !== undefined ? dq : sq;
    return `style="${rewriteCssUrlTokens(value, finalUrl, assetAuthQuery).replace(/"/g, '&quot;')}"`;
  });
  out = out.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
    (_m, open, css, close) => `${open}${rewriteCssUrlTokens(css, finalUrl, assetAuthQuery)}${close}`
  );
  return out;
}

export function processProxiedHtml(
  rawBody: string,
  finalUrl: string,
  fallbackHost: string,
  parentOrigin?: string | null,
  assetAuthQuery = ''
): {
  title: string;
  html: string;
  extractedLinks: Array<{ href: string; text: string }>;
  textPreview: string;
} {
  const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeBasicEntities(titleMatch[1]) : fallbackHost;

  const linkMatches = [...rawBody.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  const extractedLinks = linkMatches
    .slice(0, 28)
    .map((m) => {
      let resolvedHref = m[1];
      try {
        resolvedHref = new URL(m[1], finalUrl).toString();
      } catch {
        // Keep raw href fallback
      }
      return {
        href: resolvedHref,
        text: decodeBasicEntities(stripHtmlTags(m[2])) || m[1],
      };
    })
    .filter((l) => l.text.length > 0 && isSafeNavigableHref(l.href));

  const { headInject, bodyInject } = buildSrcdocRuntimeShims(finalUrl, parentOrigin);
  let cleanHtml = rawBody
    .replace(/<meta[^>]*http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '')
    .replace(/<meta[^>]*http-equiv=["']?X-Frame-Options["']?[^>]*>/gi, '');
  // বাংলা মন্তব্য (root-cause fix): subresource URL গুলো আমাদের asset proxy-দিয়ে
  // আনা হয় — opaque-origin srcdoc-এ CORP-ব্লকড সাবরিসোর্সে পেজ ভাঙত না।
  cleanHtml = rewriteProxiedSubresources(cleanHtml, finalUrl, assetAuthQuery);

  if (/<head[^>]*>/i.test(cleanHtml)) {
    cleanHtml = cleanHtml.replace(/<head([^>]*)>/i, `<head$1>${headInject}`);
  } else if (/<html[^>]*>/i.test(cleanHtml)) {
    cleanHtml = cleanHtml.replace(/<html([^>]*)>/i, `<html$1><head>${headInject}</head>`);
  } else {
    cleanHtml = `<!doctype html><html><head>${headInject}</head><body>${cleanHtml}</body></html>`;
  }

  if (/<\/body>/i.test(cleanHtml)) {
    cleanHtml = cleanHtml.replace(/<\/body>/i, `${bodyInject}</body>`);
  } else {
    cleanHtml = `${cleanHtml}${bodyInject}`;
  }

  const textPreview = stripHtmlTags(
    rawBody
      .replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, ' '),
    ' '
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);

  return {
    title,
    html: cleanHtml,
    extractedLinks,
    textPreview,
  };
}

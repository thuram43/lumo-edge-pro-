const $=id=>document.getElementById(id);
let timer=null, busy=false, cache={};
const setStatus=(s,ok=false)=>{$("status").textContent=s;$("statusDot").style.background=ok?"var(--green)":"var(--yellow)"};
const num=v=>Number(v);
function ema(values,period){let k=2/(period+1),out=[];let e=values.slice(0,period).reduce((a,b)=>a+b,0)/period;for(let i=0;i<values.length;i++){if(i<period-1){out.push(null);continue}if(i===period-1)e=values.slice(0,period).reduce((a,b)=>a+b,0)/period;else e=values[i]*k+e*(1-k);out.push(e)}return out}
function rsi(v,p=14){let g=0,l=0;for(let i=v.length-p;i<v.length;i++){let d=v[i]-v[i-1];if(d>0)g+=d;else l-=d}if(l===0)return 100;return 100-100/(1+(g/p)/(l/p))}
function std(a){let m=a.reduce((x,y)=>x+y,0)/a.length;return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/a.length)}
function analyze(candles){
 const c=candles.map(x=>num(x.close)).filter(Number.isFinite);
 if(c.length<205)throw Error("Need at least 205 M1 candles for EMA 200.");
 const e50=ema(c,50),e200=ema(c,200),r=rsi(c),fast=ema(c,12),slow=ema(c,26);
 const macd=fast.map((x,i)=>x===null||slow[i]===null?null:x-slow[i]);
 const macdValid=macd.filter(x=>x!==null),sig=ema(macdValid,9),hist=macdValid.at(-1)-sig.at(-1);
 const last=c.at(-1),prev=c.at(-2),basis=c.slice(-20),mid=basis.reduce((a,b)=>a+b,0)/20,sd=std(basis),upper=mid+2*sd,lower=mid-2*sd;
 let up=0,down=0;
 if(e50.at(-1)>e200.at(-1))up+=2;else down+=2;
 if(last>e50.at(-1))up++;else down++;
 if(r>52&&r<70)up++;if(r<48&&r>30)down++;
 if(hist>0)up++;else if(hist<0)down++;
 if(last>mid)up++;else down++;
 if(last>prev)up++;else if(last<prev)down++;
 if(last>upper){up-=1;down+=1} if(last<lower){down-=1;up+=1}
 const total=up+down,conf=Math.round(Math.max(up,down)/Math.max(1,total)*100);
 const threshold=Number($("minConf").value);
 let signal="WAIT";
 if(up>down&&conf>=threshold&&r<72)signal="CALL";
 if(down>up&&conf>=threshold&&r>28)signal="PUT";
 return {price:last,signal,confidence:conf,rsi:r,ema50:e50.at(-1),ema200:e200.at(-1),hist,upper,lower,count:c.length};
}
function render(){
 const rows=Object.entries(cache).map(([symbol,x])=>({symbol,...x})).sort((a,b)=>b.confidence-a.confidence);
 $("pairCount").textContent=rows.length;
 $("callCount").textContent=rows.filter(x=>x.signal==="CALL").length;
 $("putCount").textContent=rows.filter(x=>x.signal==="PUT").length;
 $("results").innerHTML=rows.length?rows.map(x=>`<tr><td>${escapeHtml(x.symbol)}</td><td>${x.price}</td><td><span class="signal ${x.signal}">${x.signal}</span></td><td>${x.confidence}%</td></tr>`).join(""):'<tr><td colspan="4" class="muted">No valid candle data yet.</td></tr>';
 $("lastUpdate").textContent=rows.length?"Last analysis: "+new Date().toLocaleTimeString():"Waiting for valid data.";
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function normalize(payload){
 let arr=Array.isArray(payload)?payload:(payload.candles||payload.data||payload.results||payload.items||[]);
 if(!Array.isArray(arr))throw Error("Provider JSON must contain a candles/data/results array.");
 return arr.map(x=>({time:x.time??x.timestamp??x.t,open:num(x.open??x.o),high:num(x.high??x.h),low:num(x.low??x.l),close:num(x.close??x.c),volume:num(x.volume??x.v??0)})).filter(x=>Number.isFinite(x.close));
}
async function fetchPair(symbol){
 const template=$("endpoint").value.trim();if(!template)throw Error("Enter a REST endpoint template.");
 const url=template.replaceAll("{symbol}",encodeURIComponent(symbol));
 const headers={};const key=$("apiKey").value.trim();if(key)headers[$("keyHeader").value.trim()||"Authorization"]=($("keyPrefix").value||"")+key;
 const res=await fetch(url,{headers,cache:"no-store"});if(!res.ok)throw Error(`${symbol}: HTTP ${res.status}`);
 return normalize(await res.json());
}
async function scan(){
 if(busy)return;busy=true;
 try{
 const symbols=$("symbols").value.split(",").map(x=>x.trim()).filter(Boolean);
 if(!symbols.length)throw Error("Add at least one OTC symbol.");
 const results=await Promise.allSettled(symbols.map(async s=>({s,data:await fetchPair(s)})));
 let errors=[];
 for(const item of results){if(item.status==="fulfilled"){try{cache[item.value.s]=analyze(item.value.data)}catch(e){errors.push(item.value.s+": "+e.message)}}else errors.push(String(item.reason))}
 render();if(errors.length)$("feedMessage").textContent="Some pairs failed: "+errors.slice(0,3).join(" | ");
 else $("feedMessage").textContent="All configured pairs updated successfully.";
 setStatus("LIVE DATA",true);
 }catch(e){$("feedMessage").textContent=e.message;setStatus("FEED ERROR")}
 finally{busy=false}
}
$("connectBtn").onclick=()=>{if(timer)clearInterval(timer);scan();timer=setInterval(scan,Number($("refresh").value)*1000)};
$("scanBtn").onclick=scan;
$("stopBtn").onclick=()=>{if(timer)clearInterval(timer);timer=null;setStatus("STOPPED");$("feedMessage").textContent="Automatic refresh stopped."};
$("importBtn").onclick=async()=>{
 const f=$("csvFile").files[0];if(!f){$("feedMessage").textContent="Choose a CSV file.";return}
 const lines=(await f.text()).trim().split(/\r?\n/);const start=/open/i.test(lines[0])?1:0;
 const data=lines.slice(start).map(line=>{const a=line.split(",");return {time:a[0],open:+a[1],high:+a[2],low:+a[3],close:+a[4],volume:+(a[5]||0)}}).filter(x=>Number.isFinite(x.close));
 try{cache[$("manualSymbol").value.trim()||"Imported OTC"]=analyze(data);render();setStatus("CSV ANALYZED",true);$("feedMessage").textContent="CSV analyzed. This is imported data, not a live feed."}catch(e){$("feedMessage").textContent=e.message}
};
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));

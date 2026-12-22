2.
/// <reference types="@cloudflare/workers-types" />
import { runBot, botStatus, auditBot, dailyReport, weeklyReport, BotEnv } from "./bot";

interface Env extends BotEnv {
  ASSETS: Fetcher;
  UPSTREAM: string;
  WEBUI_TOKEN: string;
  // D1 users tablosu: username, pass_sha256, role
  DB: D1Database;
  USERS_JSON?: string;
  SESSION_SECRET: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
}

const LOGIN_CSS = `
:root{--bg:#0a0a0a;--surface:#111111;--border:#262626;--text:#f0f0f0;--muted:#8f8f8f;--accent:#22c55e;--accent-d:#16a34a;--danger:#ef4444;--ok:#22c55e}
*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%}
body{background:var(--bg);color:var(--text);font-family:'Inter',system-ui,sans-serif;display:grid;place-items:center;padding:24px;position:relative;overflow:hidden}
body::before{content:'';position:absolute;inset:0;background-image:url("data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22g%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%238f8f8f%22%20stop-opacity%3D%220.10%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%238f8f8f%22%20stop-opacity%3D%220%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22%230a0a0a%22%2F%3E%3Cpath%20d%3D%22M0.0%2C447.1C3.8%2C447.0%2015.2%2C449.0%2022.9%2C446.5C30.5%2C443.9%2038.1%2C435.4%2045.7%2C431.9C53.3%2C428.4%2061.0%2C427.8%2068.6%2C425.2C76.2%2C422.7%2083.8%2C419.2%2091.4%2C416.8C99.0%2C414.4%20106.7%2C411.8%20114.3%2C410.8C121.9%2C409.8%20129.5%2C408.6%20137.1%2C410.8C144.8%2C413.0%20152.4%2C419.0%20160.0%2C423.9C167.6%2C428.8%20175.2%2C435.9%20182.9%2C440.3C190.5%2C444.7%20198.1%2C447.3%20205.7%2C450.2C213.3%2C453.1%20221.0%2C459.4%20228.6%2C457.7C236.2%2C456.0%20243.8%2C444.1%20251.4%2C440.0C259.0%2C435.8%20266.7%2C434.9%20274.3%2C432.8C281.9%2C430.6%20289.5%2C427.1%20297.1%2C427.1C304.8%2C427.0%20312.4%2C430.0%20320.0%2C432.4C327.6%2C434.8%20335.2%2C437.5%20342.9%2C441.3C350.5%2C445.2%20358.1%2C455.5%20365.7%2C455.5C373.3%2C455.4%20381.0%2C445.7%20388.6%2C441.3C396.2%2C436.9%20403.8%2C433.0%20411.4%2C429.1C419.0%2C425.1%20426.7%2C419.1%20434.3%2C417.5C441.9%2C416.0%20449.5%2C418.1%20457.1%2C419.9C464.8%2C421.7%20472.4%2C428.8%20480.0%2C428.2C487.6%2C427.7%20495.2%2C415.8%20502.9%2C416.6C510.5%2C417.5%20518.1%2C432.0%20525.7%2C433.3C533.3%2C434.6%20541.0%2C428.4%20548.6%2C424.3C556.2%2C420.1%20563.8%2C412.7%20571.4%2C408.4C579.0%2C404.1%20586.7%2C397.7%20594.3%2C398.5C601.9%2C399.3%20609.5%2C409.6%20617.1%2C413.1C624.8%2C416.6%20632.4%2C419.3%20640.0%2C419.6C647.6%2C419.9%20655.2%2C413.0%20662.9%2C414.9C670.5%2C416.9%20678.1%2C427.1%20685.7%2C431.3C693.3%2C435.4%20701.0%2C438.4%20708.6%2C439.8C716.2%2C441.2%20723.8%2C441.4%20731.4%2C439.8C739.0%2C438.3%20746.7%2C430.7%20754.3%2C430.6C761.9%2C430.4%20769.5%2C437.7%20777.1%2C439.0C784.8%2C440.4%20792.4%2C435.8%20800.0%2C438.7C807.6%2C441.6%20815.2%2C453.9%20822.9%2C456.4C830.5%2C458.9%20838.1%2C454.4%20845.7%2C453.6C853.3%2C452.8%20861.0%2C452.8%20868.6%2C451.6C876.2%2C450.3%20883.8%2C448.3%20891.4%2C446.2C899.0%2C444.1%20906.7%2C442.4%20914.3%2C439.1C921.9%2C435.9%20929.5%2C430.7%20937.1%2C426.9C944.8%2C423.1%20952.4%2C416.4%20960.0%2C416.3C967.6%2C416.2%20975.2%2C426.7%20982.9%2C426.5C990.5%2C426.3%20998.1%2C416.5%201005.7%2C415.1C1013.3%2C413.8%201021.0%2C420.2%201028.6%2C418.4C1036.2%2C416.6%201043.8%2C404.3%201051.4%2C404.3C1059.0%2C404.2%201066.7%2C417.5%201074.3%2C417.9C1081.9%2C418.2%201089.5%2C406.9%201097.1%2C406.3C1104.8%2C405.8%201112.4%2C410.3%201120.0%2C414.6C1127.6%2C418.9%201135.2%2C429.2%201142.9%2C432.3C1150.5%2C435.4%201158.1%2C430.1%201165.7%2C433.1C1173.3%2C436.0%201181.0%2C445.3%201188.6%2C450.1C1196.2%2C455.0%201203.8%2C462.9%201211.4%2C462.3C1219.0%2C461.8%201226.7%2C447.8%201234.3%2C446.7C1241.9%2C445.6%201249.5%2C453.3%201257.1%2C455.9C1264.8%2C458.4%201272.4%2C461.6%201280.0%2C461.9C1287.6%2C462.2%201295.2%2C459.8%201302.9%2C457.7C1310.5%2C455.5%201318.1%2C451.2%201325.7%2C449.3C1333.3%2C447.4%201341.0%2C448.6%201348.6%2C446.3C1356.2%2C444.0%201363.8%2C437.9%201371.4%2C435.6C1379.0%2C433.2%201386.7%2C433.3%201394.3%2C432.0C1401.9%2C430.8%201409.5%2C426.3%201417.1%2C428.2C1424.8%2C430.0%201432.4%2C439.2%201440.0%2C443.1C1447.6%2C447.0%201455.2%2C447.5%201462.9%2C451.4C1470.5%2C455.2%201478.1%2C466.1%201485.7%2C466.2C1493.3%2C466.2%201501.0%2C456.9%201508.6%2C451.7C1516.2%2C446.5%201523.8%2C436.1%201531.4%2C434.9C1539.0%2C433.7%201546.7%2C444.7%201554.3%2C444.4C1561.9%2C444.2%201569.5%2C433.6%201577.1%2C433.4C1584.8%2C433.3%201596.2%2C441.9%201600.0%2C443.6L1600%2C900L0%2C900Z%22%20fill%3D%22url(%23g)%22%2F%3E%3Cpath%20d%3D%22M0.0%2C447.1C3.8%2C447.0%2015.2%2C449.0%2022.9%2C446.5C30.5%2C443.9%2038.1%2C435.4%2045.7%2C431.9C53.3%2C428.4%2061.0%2C427.8%2068.6%2C425.2C76.2%2C422.7%2083.8%2C419.2%2091.4%2C416.8C99.0%2C414.4%20106.7%2C411.8%20114.3%2C410.8C121.9%2C409.8%20129.5%2C408.6%20137.1%2C410.8C144.8%2C413.0%20152.4%2C419.0%20160.0%2C423.9C167.6%2C428.8%20175.2%2C435.9%20182.9%2C440.3C190.5%2C444.7%20198.1%2C447.3%20205.7%2C450.2C213.3%2C453.1%20221.0%2C459.4%20228.6%2C457.7C236.2%2C456.0%20243.8%2C444.1%20251.4%2C440.0C259.0%2C435.8%20266.7%2C434.9%20274.3%2C432.8C281.9%2C430.6%20289.5%2C427.1%20297.1%2C427.1C304.8%2C427.0%20312.4%2C430.0%20320.0%2C432.4C327.6%2C434.8%20335.2%2C437.5%20342.9%2C441.3C350.5%2C445.2%20358.1%2C455.5%20365.7%2C455.5C373.3%2C455.4%20381.0%2C445.7%20388.6%2C441.3C396.2%2C436.9%20403.8%2C433.0%20411.4%2C429.1C419.0%2C425.1%20426.7%2C419.1%20434.3%2C417.5C441.9%2C416.0%20449.5%2C418.1%20457.1%2C419.9C464.8%2C421.7%20472.4%2C428.8%20480.0%2C428.2C487.6%2C427.7%20495.2%2C415.8%20502.9%2C416.6C510.5%2C417.5%20518.1%2C432.0%20525.7%2C433.3C533.3%2C434.6%20541.0%2C428.4%20548.6%2C424.3C556.2%2C420.1%20563.8%2C412.7%20571.4%2C408.4C579.0%2C404.1%20586.7%2C397.7%20594.3%2C398.5C601.9%2C399.3%20609.5%2C409.6%20617.1%2C413.1C624.8%2C416.6%20632.4%2C419.3%20640.0%2C419.6C647.6%2C419.9%20655.2%2C413.0%20662.9%2C414.9C670.5%2C416.9%20678.1%2C427.1%20685.7%2C431.3C693.3%2C435.4%20701.0%2C438.4%20708.6%2C439.8C716.2%2C441.2%20723.8%2C441.4%20731.4%2C439.8C739.0%2C438.3%20746.7%2C430.7%20754.3%2C430.6C761.9%2C430.4%20769.5%2C437.7%20777.1%2C439.0C784.8%2C440.4%20792.4%2C435.8%20800.0%2C438.7C807.6%2C441.6%20815.2%2C453.9%20822.9%2C456.4C830.5%2C458.9%20838.1%2C454.4%20845.7%2C453.6C853.3%2C452.8%20861.0%2C452.8%20868.6%2C451.6C876.2%2C450.3%20883.8%2C448.3%20891.4%2C446.2C899.0%2C444.1%20906.7%2C442.4%20914.3%2C439.1C921.9%2C435.9%20929.5%2C430.7%20937.1%2C426.9C944.8%2C423.1%20952.4%2C416.4%20960.0%2C416.3C967.6%2C416.2%20975.2%2C426.7%20982.9%2C426.5C990.5%2C426.3%20998.1%2C416.5%201005.7%2C415.1C1013.3%2C413.8%201021.0%2C420.2%201028.6%2C418.4C1036.2%2C416.6%201043.8%2C404.3%201051.4%2C404.3C1059.0%2C404.2%201066.7%2C417.5%201074.3%2C417.9C1081.9%2C418.2%201089.5%2C406.9%201097.1%2C406.3C1104.8%2C405.8%201112.4%2C410.3%201120.0%2C414.6C1127.6%2C418.9%201135.2%2C429.2%201142.9%2C432.3C1150.5%2C435.4%201158.1%2C430.1%201165.7%2C433.1C1173.3%2C436.0%201181.0%2C445.3%201188.6%2C450.1C1196.2%2C455.0%201203.8%2C462.9%201211.4%2C462.3C1219.0%2C461.8%201226.7%2C447.8%201234.3%2C446.7C1241.9%2C445.6%201249.5%2C453.3%201257.1%2C455.9C1264.8%2C458.4%201272.4%2C461.6%201280.0%2C461.9C1287.6%2C462.2%201295.2%2C459.8%201302.9%2C457.7C1310.5%2C455.5%201318.1%2C451.2%201325.7%2C449.3C1333.3%2C447.4%201341.0%2C448.6%201348.6%2C446.3C1356.2%2C444.0%201363.8%2C437.9%201371.4%2C435.6C1379.0%2C433.2%201386.7%2C433.3%201394.3%2C432.0C1401.9%2C430.8%201409.5%2C426.3%201417.1%2C428.2C1424.8%2C430.0%201432.4%2C439.2%201440.0%2C443.1C1447.6%2C447.0%201455.2%2C447.5%201462.9%2C451.4C1470.5%2C455.2%201478.1%2C466.1%201485.7%2C466.2C1493.3%2C466.2%201501.0%2C456.9%201508.6%2C451.7C1516.2%2C446.5%201523.8%2C436.1%201531.4%2C434.9C1539.0%2C433.7%201546.7%2C444.7%201554.3%2C444.4C1561.9%2C444.2%201569.5%2C433.6%201577.1%2C433.4C1584.8%2C433.3%201596.2%2C441.9%201600.0%2C443.6%22%20fill%3D%22none%22%20stroke%3D%22%236b6b6b%22%20stroke-width%3D%222%22%20opacity%3D%220.35%22%2F%3E%3C%2Fsvg%3E");background-size:cover;background-position:center;pointer-events:none;opacity:.8}
.wrap{width:100%;max-width:380px;position:relative;z-index:1}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:28px 26px;box-shadow:0 1px 0 rgba(255,255,255,.04) inset,0 20px 40px rgba(0,0,0,.5)}
h1{font-size:19px;font-weight:600;letter-spacing:-.02em;margin-bottom:4px}
.sub{font-size:13px;color:var(--muted);margin-bottom:22px}
label{display:block;font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:500;letter-spacing:.02em}
input{width:100%;padding:11px 12px;margin-bottom:14px;background:#0d0d0d;color:var(--text);border:1px solid var(--border);border-radius:8px;font:inherit;font-size:14px;transition:border-color .15s,box-shadow .15s}
input::placeholder{color:#5c5c5c}input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(34,197,94,.15)}
button{width:100%;padding:12px;background:var(--accent);color:#04120a;border:0;border-radius:8px;font:inherit;font-weight:600;font-size:14px;cursor:pointer;letter-spacing:-.01em;transition:background .15s,transform .05s}
button:hover{background:var(--accent-d)}button:active{transform:translateY(1px)}button:disabled{opacity:.6;cursor:wait}
.error{color:var(--danger);font-size:13px;min-height:18px;margin-bottom:12px;display:flex;align-items:center;gap:6px}
.ok{color:#22c55e;font-size:13px;min-height:18px;margin-bottom:12px}
.row{display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;font-size:12.5px}
.row a{color:var(--accent);text-decoration:none}.row a:hover{text-decoration:underline}
.foot{text-align:center;font-size:13px;color:var(--muted);margin-top:18px}.foot a{color:var(--accent);text-decoration:none;font-weight:500}.foot a:hover{text-decoration:underline}
.back{display:block;text-align:center;margin-top:16px;color:var(--accent);text-decoration:none;font-size:13px}
.secure{text-align:center;font-size:11.5px;color:var(--muted);margin-top:22px;line-height:1.6}.secure strong{color:#b5b5b5;font-weight:500}
`;

const LOGIN_PAGE = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Giriş — bulut</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${LOGIN_CSS}</style></head><body><div class="wrap">
<form class="card" id="f" autocomplete="on" novalidate>
<h1>Hoşgeldiniz</h1><p class="sub">Devam etmek için giriş yap.</p>
<p class="error" id="err"></p>
<label for="u">Kullanıcı adı</label><input id="u" required autocomplete="username" autofocus spellcheck="false">
<label for="p">Şifre</label><input id="p" type="password" required autocomplete="current-password">
<button type="submit" id="btn">Giriş yap</button>
<div class="foot">Hesabın yok mu? <a href="/register">Kayıt ol</a></div>
</form>
<p class="secure"><strong>HTTPS ile şifreli bağlantı.</strong><br>Oturumun 12 saat sonra otomatik kapanır.</p>
</div><script>
const f=document.getElementById('f'),e=document.getElementById('err'),b=document.getElementById('btn'),u=document.getElementById('u'),p=document.getElementById('p');
f.addEventListener('submit',async(ev)=>{ev.preventDefault();e.textContent='';b.disabled=true;b.textContent='Giriş yapılıyor…';
try{const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({username:u.value.trim(),password:p.value})});
const j=await r.json().catch(()=>({}));if(!r.ok){e.textContent=j.error||'Giriş başarısız.';b.disabled=false;b.textContent='Giriş yap';return}
location.href='/';}catch{e.textContent='Bağlantı hatası.';b.disabled=false;b.textContent='Giriş yap';}});
</script></body></html>`;

const ACCOUNT_PAGE = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hesap — bulut</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#0a0a0a;--surface:#111111;--border:#262626;--text:#f0f0f0;--muted:#8f8f8f;--accent:#22c55e;--accent-d:#16a34a;--ok:#22c55e;--danger:#ef4444}
*{box-sizing:border-box;margin:0;padding:0}body{background:var(--bg);color:var(--text);font-family:'Inter',system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:28px 26px;width:100%;max-width:380px;box-shadow:0 20px 40px rgba(0,0,0,.35)}
h1{font-size:19px;font-weight:600;letter-spacing:-.02em;margin-bottom:4px}.sub{font-size:13px;color:var(--muted);margin-bottom:20px}
label{display:block;font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:500}
input{width:100%;padding:11px 12px;margin-bottom:14px;background:#0d0d0d;color:var(--text);border:1px solid var(--border);border-radius:8px;font:inherit;font-size:14px}
input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(232,163,61,.15)}
button{width:100%;padding:12px;background:var(--accent);color:#0d0d0d;border:0;border-radius:8px;font:inherit;font-weight:600;font-size:14px;cursor:pointer}
button:hover{background:var(--accent-d)}button:disabled{opacity:.6;cursor:wait}
.error{color:var(--danger);font-size:13px;min-height:18px;margin-bottom:12px}
.ok{color:var(--ok);font-size:13px;min-height:18px;margin-bottom:12px}
.back{display:block;text-align:center;margin-top:16px;color:var(--accent);text-decoration:none;font-size:13px}
</style></head><body><div class="card">
<h1>Hesap ayarları</h1><p class="sub">Kullanıcı adını ve şifreni değiştirebilirsin.</p>
<p class="error" id="err"></p><p class="ok" id="ok"></p>
<form id="f">
<label for="un">Yeni kullanıcı adı</label><input id="un" autocomplete="username">
<label for="cur">Mevcut şifre</label><input id="cur" type="password" required autocomplete="current-password">
<label for="np">Yeni şifre (en az 8 karakter)</label><input id="np" type="password" required minlength="8" autocomplete="new-password">
<label for="np2">Yeni şifre (tekrar)</label><input id="np2" type="password" required minlength="8" autocomplete="new-password">
<button type="submit" id="btn">Kaydet</button>
</form>
<a class="back" href="/">&larr; Panele dön</a>
</div><script>
const f=document.getElementById('f'),err=document.getElementById('err'),ok=document.getElementById('ok'),btn=document.getElementById('btn');
f.addEventListener('submit',async(ev)=>{ev.preventDefault();err.textContent='';ok.textContent='';
if(document.getElementById('np').value!==document.getElementById('np2').value){err.textContent='Şifreler eşleşmiyor.';return}
btn.disabled=true;btn.textContent='Kaydediliyor…';
try{const r=await fetch('/api/auth/account',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({username:document.getElementById('un').value.trim(),current:document.getElementById('cur').value,new:document.getElementById('np').value})});
const j=await r.json().catch(()=>({}));if(!r.ok){err.textContent=j.error||'Hata.';btn.disabled=false;btn.textContent='Kaydet';return}
ok.textContent='Kaydedildi. Yeni bilgilerle tekrar giriş yapman gerekebilir.';f.reset();}catch{err.textContent='Bağlantı hatası.'}btn.disabled=false;btn.textContent='Kaydet';});
</script></body></html>`;

const ADMIN_PAGE = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Admin — kullanıcılar</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--bg:#0a0a0a;--surface:#111111;--surface2:#0d0d0d;--border:#262626;--text:#f0f0f0;--muted:#8f8f8f;--accent:#22c55e;--accent-d:#16a34a;--ok:#22c55e;--danger:#ef4444;--warn:#e8a33d}
*{box-sizing:border-box;margin:0;padding:0}body{background:var(--bg);color:var(--text);font-family:'Inter',system-ui,sans-serif;padding:28px 18px}
.wrap{max-width:760px;margin:0 auto}
h1{font-size:20px;font-weight:600;letter-spacing:-.02em;margin-bottom:4px}
.sub{font-size:13px;color:var(--muted);margin-bottom:20px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:20px 22px;margin-bottom:18px}
label{display:block;font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:500}
input,select{background:var(--surface2);border:1px solid var(--border);border-radius:8px;color:var(--text);font:inherit;font-size:13px;padding:9px 11px;outline:none}
input:focus,select:focus{border-color:var(--accent)}
.row{display:flex;gap:10px;flex-wrap:wrap}.row>div{flex:1;min-width:140px}
button{padding:9px 14px;background:var(--accent);color:#04120a;border:0;border-radius:8px;font:inherit;font-weight:600;font-size:13px;cursor:pointer}
button:hover{background:var(--accent-d)}button:disabled{opacity:.6;cursor:wait}
button.ghost{background:transparent;border:1px solid var(--border);color:var(--text)}
button.ghost:hover{border-color:var(--accent);color:var(--accent)}
button.danger{background:transparent;border:1px solid var(--danger);color:var(--danger)}
button.danger:hover{background:rgba(239,68,68,.12)}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding:8px 10px;border-bottom:1px solid var(--border)}
td{padding:10px;border-bottom:1px solid var(--border);vertical-align:middle}
tr:last-child td{border-bottom:none}
.mono{font-family:'JetBrains Mono',monospace;font-size:12px}
.pill{display:inline-block;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:600}
.pill.admin{background:rgba(232,163,61,.15);color:var(--warn)}
.pill.user{background:rgba(34,197,94,.12);color:var(--accent)}
.msg{font-size:13px;min-height:18px;margin-top:10px}.msg.err{color:var(--danger)}.msg.ok{color:var(--ok)}
.back{display:inline-block;margin-top:6px;color:var(--accent);text-decoration:none;font-size:13px}
.actions{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
</style></head><body><div class="wrap">
<h1>Kullanıcı yönetimi</h1><p class="sub">Hesap oluştur, rol ata, şifre sıfırla veya sil.</p>
<div class="card">
  <div class="row">
    <div><label>Kullanıcı adı</label><input id="nu" placeholder="kullanici_adi" autocomplete="off"></div>
    <div><label>Şifre</label><input id="np" type="password" placeholder="en az 8 karakter" autocomplete="new-password"></div>
    <div style="max-width:130px"><label>Rol</label><select id="nr"><option value="user">user</option><option value="admin">admin</option></select></div>
  </div>
  <div style="margin-top:12px"><button id="addBtn">+ Kullanıcı ekle</button> <span class="msg" id="addMsg"></span></div>
</div>
<div class="card">
  <table><thead><tr><th>Kullanıcı</th><th>Rol</th><th>Kayıt</th><th style="text-align:right">İşlem</th></tr></thead>
  <tbody id="userRows"><tr><td colspan="4" style="color:var(--muted)">Yükleniyor…</td></tr></tbody></table>
</div>
<a class="back" href="/">&larr; Panele dön</a>
</div><script>
const $=id=>document.getElementById(id);
const msg=(el,t,c)=>{el.textContent=t;el.className='msg '+(c||'')};
async function api(path,method,body){const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},credentials:'include',body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Hata');return j}
async function load(){
  try{
    const d=await api('/api/admin/users','GET');
    $('userRows').innerHTML=d.users.map(u=>'<tr><td class="mono">'+u.username+(u.username===d.me?' <span style="color:var(--muted);font-size:11px">(sen)</span>':'')+'</td>'+
      '<td><span class="pill '+u.role+'">'+u.role+'</span></td>'+
      '<td class="mono" style="color:var(--muted);font-size:11px">'+(u.created_at?new Date(u.created_at*1000).toLocaleDateString('tr-TR'):'—')+'</td>'+
      '<td><div class="actions">'+
      '<button class="ghost" onclick="setRole(\\''+u.username+'\\',\\''+(u.role==='admin'?'user':'admin')+'\\')">'+(u.role==='admin'?'user yap':'admin yap')+'</button>'+
      '<button class="ghost" onclick="resetPw(\\''+u.username+'\\')">Şifre</button>'+
      '<button class="danger" onclick="delUser(\\''+u.username+'\\')">Sil</button>'+
      '</div></td></tr>').join('')||'<tr><td colspan="4" style="color:var(--muted)">Kullanıcı yok</td></tr>';
  }catch(e){$('userRows').innerHTML='<tr><td colspan="4" style="color:var(--danger)">'+e.message+'</td></tr>'}
}
$('addBtn').onclick=async()=>{
  const m=$('addMsg');msg(m,'','');
  try{await api('/api/admin/users','POST',{username:$('nu').value.trim(),password:$('np').value,role:$('nr').value});
    $('nu').value='';$('np').value='';msg(m,'Eklendi.','ok');load();
  }catch(e){msg(m,e.message,'err')}
};
async function setRole(u,r){try{await api('/api/admin/role','POST',{username:u,role:r});load()}catch(e){alert(e.message)}}
async function resetPw(u){const p=prompt(u+' için yeni şifre (en az 8 karakter):');if(!p)return;try{await api('/api/admin/password','POST',{username:u,password:p});alert('Şifre güncellendi.')}catch(e){alert(e.message)}}
async function delUser(u){if(!confirm(u+' silinsin mi?'))return;try{await api('/api/admin/delete','POST',{username:u});load()}catch(e){alert(e.message)}}
load();
</script></body></html>`;

interface BgCfg { style: string; color: string; opacity: number }

const BG_DEFAULT: BgCfg = { style: "wave", color: "#8f8f8f", opacity: 0.8 };
const BG_STYLES = ["wave", "candles", "line", "none"];
const BG_COLORS = ["#8f8f8f", "#22c55e", "#ef4444", "#3b82f6", "#e8a33d", "#a855f7"];

async function getBg(env: Env): Promise<BgCfg> {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'bg'").first<{ value: string }>();
    if (row) {
      const c = JSON.parse(row.value);
      return {
        style: BG_STYLES.includes(c.style) ? c.style : BG_DEFAULT.style,
        color: /^#[0-9a-fA-F]{6}$/.test(c.color || "") ? c.color : BG_DEFAULT.color,
        opacity: Math.min(1, Math.max(0, Number(c.opacity ?? BG_DEFAULT.opacity))),
      };
    }
  } catch { /* tablo yoksa varsayilan */ }
  return { ...BG_DEFAULT };
}

const lcg = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const svgUri = (s: string) => "data:image/svg+xml;utf8," + encodeURIComponent(s);

function bgSvg(c: BgCfg): string {
  const W = 1600, H = 900;
  const rect = `<rect width="${W}" height="${H}" fill="#0a0a0a"/>`;
  if (c.style === "candles") {
    const rnd = lcg(7);
    let s = "";
    for (let x = 20; x < W - 30;) {
      const w = 12 + rnd() * 12;
      const o = H * (0.3 + rnd() * 0.35);
      const cl = o + (rnd() - 0.52) * H * 0.3;
      const up = cl < o;
      const col = up ? "#2ee06f" : "#ff4d5e";
      const t = Math.min(o, cl) - rnd() * H * 0.12;
      const b = Math.max(o, cl) + rnd() * H * 0.12;
      s += `<line x1="${(x + w / 2).toFixed(0)}" y1="${t.toFixed(0)}" x2="${(x + w / 2).toFixed(0)}" y2="${b.toFixed(0)}" stroke="${col}" stroke-width="2"/>`;
      s += `<rect x="${x.toFixed(0)}" y="${Math.min(o, cl).toFixed(0)}" width="${w.toFixed(0)}" height="${Math.max(6, Math.abs(cl - o)).toFixed(0)}" fill="${col}"/>`;
      x += w + 8 + rnd() * 14;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${rect}${s}</svg>`;
  }
  if (c.style === "line") {
    const pts: [number, number][] = [];
    let y = H * 0.6;
    for (let i = 0; i <= 48; i++) {
      const x = (i / 48) * W;
      y += (H * 0.45 - y) * 0.045 + (lcg(i * 7 + 11)() - 0.47) * H * 0.055;
      pts.push([x, y]);
    }
    const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(0)},${p[1].toFixed(0)}`).join(" ");
    const area = `${line} L${W},${H} L0,${H} Z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.color}" stop-opacity="0.28"/><stop offset="1" stop-color="${c.color}" stop-opacity="0"/></linearGradient></defs>${rect}<path d="${area}" fill="url(#g)"/><path d="${line}" fill="none" stroke="${c.color}" stroke-width="3" stroke-linejoin="round"/></svg>`;
  }
  // wave (varsayilan)
  let d = "", dl = "";
  for (let x = 0; x <= W; x += 16) {
    const y = H * 0.5 + Math.sin(x / 210 + 1.3) * H * 0.07 + Math.sin(x / 83 + 0.5) * H * 0.045 + Math.sin(x / 31 + 2.1) * H * 0.02;
    d += `${x ? "L" : "M"}${x},${y.toFixed(1)} `;
    dl += `${x ? "L" : "M"}${x},${(y - H * 0.16).toFixed(1)} `;
  }
  const area = `${d}L${W},${H} L0,${H} Z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.color}" stop-opacity="0.14"/><stop offset="1" stop-color="${c.color}" stop-opacity="0"/></linearGradient></defs>${rect}<path d="${area}" fill="url(#g)"/><path d="${d}" fill="none" stroke="${c.color}" stroke-width="2.5" opacity="0.5"/><path d="${dl}" fill="none" stroke="${c.color}" stroke-width="1.5" opacity="0.3"/></svg>`;
}

function bgCss(c: BgCfg): string {
  if (c.style === "none") return "body::before{display:none}";
  return `body::before{background-image:url("${svgUri(bgSvg(c))}");opacity:${c.opacity}}`;
}

function loginPage(extraCss: string): string {
  return LOGIN_PAGE.replace("</style>", `${extraCss}</style>`);
}

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}

const b64u = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => JSON.parse(atob(s.replace(/-/g, "+").replace(/_/g, "/")));

async function makeSession(env: Env, username: string, role: string): Promise<string> {
  const payload = b64u({ u: username, r: role, exp: Date.now() + 12 * 3600 * 1000 });
  return `${payload}.${await hmac(env.SESSION_SECRET, payload)}`;
}

async function checkSession(env: Env, token: string | null): Promise<{ u: string; r: string } | null> {
  if (!token) return null;
  const [p, sig] = token.split(".");
  if (!p || !sig) return null;
  if ((await hmac(env.SESSION_SECRET, p)) !== sig) return null;
  try {
    const d = unb64u(p);
    if (d.exp < Date.now()) return null;
    return { u: d.u, r: d.r };
  } catch { return null; }
}

const cookieToken = (req: Request) =>
  (req.headers.get("Cookie") || "").split(";").map(c => c.trim()).find(c => c.startsWith("ft_session="))?.slice(11) || null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // --- Auth endpoints ---
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      let body: any = {};
      try { body = await request.json(); } catch { /* empty */ }
      let u: { pass_sha256: string; role: string } | null = null;
      try {
        const row = await env.DB.prepare("SELECT pass_sha256, role FROM users WHERE username = ?")
          .bind((body.username || "").toLowerCase()).first<{ pass_sha256: string; role: string }>();
        if (row) u = row;
      } catch { /* DB hatasi -> USERS_JSON fallback */ }
      if (!u) {
        const users = JSON.parse(env.USERS_JSON || "{}");
        u = users[(body.username || "").toLowerCase()] || null;
      }
      const uname = (body.username || "").toLowerCase();
      if (!u || (await sha256(body.password || "")) !== u.pass_sha256) {
        return new Response(JSON.stringify({ error: "Kullanıcı adı veya şifre hatalı." }), { status: 401, headers: { "Content-Type": "application/json" } });
      }
      const token = await makeSession(env, uname, u.role || "admin");
      return new Response(JSON.stringify({ ok: true, username: uname, role: u.role || "admin" }), {
        headers: {
          "Content-Type": "application/json",
          "Set-Cookie": `ft_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200`,
        },
      });
    }

    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "Content-Type": "application/json", "Set-Cookie": "ft_session=; Path=/; HttpOnly; Secure; Max-Age=0" },
      });
    }

    if (url.pathname === "/api/auth/me") {
      const sess = await checkSession(env, cookieToken(request));
      return new Response(JSON.stringify(sess ? { username: sess.u, role: sess.r } : { error: "unauthorized" }), {
        status: sess ? 200 : 401, headers: { "Content-Type": "application/json" },
      });
    }

    // --- Hesap ayarlari: kullanici adi + sifre degistir (oturumlu) ---
    if (url.pathname === "/api/auth/account" && request.method === "POST") {
      const sess = await checkSession(env, cookieToken(request));
      const j = (o: object, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
      if (!sess) return j({ error: "unauthorized" }, 401);
      let body: any = {};
      try { body = await request.json(); } catch { /* empty */ }
      const cur = body.current || "";
      const np = body.new || "";
      const newName = (body.username || "").toLowerCase().trim();
      if (np.length < 8) return j({ error: "Yeni şifre en az 8 karakter." }, 400);
      if (newName && (newName.length < 3 || !/^[a-z0-9_.-]+$/.test(newName))) return j({ error: "Geçersiz kullanıcı adı." }, 400);

      const user = await env.DB.prepare("SELECT pass_sha256 FROM users WHERE username = ?").bind(sess.u).first<{ pass_sha256: string }>();
      if (!user || (await sha256(cur)) !== user.pass_sha256) return j({ error: "Mevcut şifre hatalı." }, 401);

      const hash = await sha256(np);
      const target = newName || sess.u;
      if (newName && newName !== sess.u) {
        const exists = await env.DB.prepare("SELECT 1 FROM users WHERE username = ?").bind(newName).first();
        if (exists) return j({ error: "Bu kullanıcı adı zaten alınmış." }, 409);
        await env.DB.prepare("UPDATE users SET username = ?, pass_sha256 = ?, updated_at = unixepoch() WHERE username = ?")
          .bind(newName, hash, sess.u).run();
      } else {
        await env.DB.prepare("UPDATE users SET pass_sha256 = ?, updated_at = unixepoch() WHERE username = ?")
          .bind(hash, sess.u).run();
      }
      return j({ ok: true, username: target });
    }

    // --- Sayfalar ---
    if (url.pathname === "/login") {
      const h = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return new Response(loginPage(bgCss(await getBg(env))), { headers: h });
    }

    // --- Session check for everything else ---
    const sess = await checkSession(env, cookieToken(request));
    if (!sess) {
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ft/")) {
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
      }
      return Response.redirect(new URL("/login", url), 302);
    }

    // --- Hesap sayfasi (oturumlu) ---
    if (url.pathname === "/account") {
      const h = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" });
      return new Response(ACCOUNT_PAGE, { headers: h });
    }

    // --- Admin paneli (sadece admin) ---
    if (url.pathname === "/admin") {
      if (sess.r !== "admin") return Response.redirect(new URL("/", url), 302);
      const h = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" });
      return new Response(ADMIN_PAGE, { headers: h });
    }
    if (url.pathname.startsWith("/api/admin/")) {
      const j = (o: object, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
      if (sess.r !== "admin") return j({ error: "admin gerekli" }, 403);
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY, pass_sha256 TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user',
        created_at INTEGER, updated_at INTEGER
      )`).run();

      if (url.pathname === "/api/admin/users" && request.method === "GET") {
        const rows = await env.DB.prepare("SELECT username, role, created_at FROM users ORDER BY created_at").all();
        return j({ users: rows.results, me: sess.u });
      }
      if (url.pathname === "/api/admin/users" && request.method === "POST") {
        let body: any = {};
        try { body = await request.json(); } catch { /* empty */ }
        const uname = (body.username || "").toLowerCase().trim();
        const pw = body.password || "";
        const role = body.role === "admin" ? "admin" : "user";
        if (uname.length < 3 || !/^[a-z0-9_.-]+$/.test(uname)) return j({ error: "Geçersiz kullanıcı adı (3+ karakter, a-z 0-9 _ . -)." }, 400);
        if (pw.length < 8) return j({ error: "Şifre en az 8 karakter." }, 400);
        const exists = await env.DB.prepare("SELECT 1 FROM users WHERE username = ?").bind(uname).first();
        if (exists) return j({ error: "Bu kullanıcı adı zaten var." }, 409);
        await env.DB.prepare("INSERT INTO users (username, pass_sha256, role, created_at, updated_at) VALUES (?,?,?,?,unixepoch())")
          .bind(uname, await sha256(pw), role).run();
        return j({ ok: true, username: uname, role });
      }
      if (url.pathname === "/api/admin/role" && request.method === "POST") {
        let body: any = {};
        try { body = await request.json(); } catch { /* empty */ }
        const uname = (body.username || "").toLowerCase().trim();
        const role = body.role === "admin" ? "admin" : "user";
        if (uname === sess.u && role !== "admin") return j({ error: "Kendi admin yetkini kaldıramazsın." }, 400);
        const admins = await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").first<{ c: number }>();
        const target = await env.DB.prepare("SELECT role FROM users WHERE username = ?").bind(uname).first<{ role: string }>();
        if (!target) return j({ error: "Kullanıcı bulunamadı." }, 404);
        if (target.role === "admin" && role !== "admin" && (admins?.c ?? 0) <= 1) return j({ error: "Son admin düşürülemez." }, 400);
        await env.DB.prepare("UPDATE users SET role = ?, updated_at = unixepoch() WHERE username = ?").bind(role, uname).run();
        return j({ ok: true });
      }
      if (url.pathname === "/api/admin/password" && request.method === "POST") {
        let body: any = {};
        try { body = await request.json(); } catch { /* empty */ }
        const uname = (body.username || "").toLowerCase().trim();
        const pw = body.password || "";
        if (pw.length < 8) return j({ error: "Şifre en az 8 karakter." }, 400);
        const r = await env.DB.prepare("UPDATE users SET pass_sha256 = ?, updated_at = unixepoch() WHERE username = ?")
          .bind(await sha256(pw), uname).run();
        if (!(r.meta?.changes ?? 0)) return j({ error: "Kullanıcı bulunamadı." }, 404);
        return j({ ok: true });
      }
      if (url.pathname === "/api/admin/delete" && request.method === "POST") {
        let body: any = {};
        try { body = await request.json(); } catch { /* empty */ }
        const uname = (body.username || "").toLowerCase().trim();
        if (uname === sess.u) return j({ error: "Kendi hesabını silemezsin." }, 400);
        const target = await env.DB.prepare("SELECT role FROM users WHERE username = ?").bind(uname).first<{ role: string }>();
        if (!target) return j({ error: "Kullanıcı bulunamadı." }, 404);
        if (target.role === "admin") {
          const admins = await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").first<{ c: number }>();
          if ((admins?.c ?? 0) <= 1) return j({ error: "Son admin silinemez." }, 400);
        }
        await env.DB.prepare("DELETE FROM users WHERE username = ?").bind(uname).run();
        return j({ ok: true });
      }
      return j({ error: "not found" }, 404);
    }

    // --- Giris sayfasi arka plan ayarlari (oturumlu) ---
    if (url.pathname === "/api/bg") {
      const j = (o: object, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
      if (request.method === "GET") return j(await getBg(env));
      if (request.method === "POST") {
        if (sess.r !== "admin") return j({ error: "admin gerekli" }, 403);
        let body: any = {};
        try { body = await request.json(); } catch { /* empty */ }
        const cfg: BgCfg = {
          style: BG_STYLES.includes(body.style) ? body.style : BG_DEFAULT.style,
          color: /^#[0-9a-fA-F]{6}$/.test(body.color || "") ? body.color : BG_DEFAULT.color,
          opacity: Math.min(1, Math.max(0, Number(body.opacity ?? BG_DEFAULT.opacity))),
        };
        await env.DB.prepare("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
        await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('bg', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
          .bind(JSON.stringify(cfg)).run();
        return j({ ok: true, ...cfg });
      }
      return j({ error: "method" }, 405);
    }

    // --- Mini bot durumu (oturumlu) ---
    if (url.pathname === "/api/bot/status") {
      const j = (o: object, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
      if (request.method !== "GET") return j({ error: "method" }, 405);
      const sess = await checkSession(env, cookieToken(request));
      if (!sess) return j({ error: "unauthorized" }, 401);
      return j(await botStatus(env, url.searchParams.get("bot") || undefined));
    }
    if (url.pathname === "/api/bot/run") {
      const j = (o: object, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
      if (request.method !== "POST") return j({ error: "method" }, 405);
      const sess = await checkSession(env, cookieToken(request));
      if (!sess || sess.r !== "admin") return j({ error: "admin gerekli" }, 403);
      return j({ ok: true, log: await runBot(env) });
    }

    // --- API + upstream proxy ---
    // user rolu: sadece okuma (GET). Yazma/işlem admin'e özel.
    if (sess.r !== "admin" && request.method !== "GET" && request.method !== "HEAD") {
      return new Response(JSON.stringify({ error: "admin gerekli" }), { status: 403, headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ft/")) {
      const upstream = env.UPSTREAM + url.pathname + url.search;
      const headers = new Headers(request.headers);
      headers.set("X-Webui-Token", env.WEBUI_TOKEN);
      headers.delete("Cookie");
      const resp = await fetch(upstream, {
        method: request.method,
        headers,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
      });
      const out = new Headers(resp.headers);
      out.set("Access-Control-Allow-Origin", "*");
      return new Response(resp.body, { status: resp.status, headers: out });
    }

    const resp = await env.ASSETS.fetch(request);
    // index.html ve HTML yanıtlarını edge cache'e sokma (auth arkası)
    const ct = resp.headers.get("Content-Type") || "";
    if (ct.includes("text/html")) {
      const h = new Headers(resp.headers);
      h.set("Cache-Control", "private, no-store");
      return new Response(resp.body, { status: resp.status, headers: h });
    }
    return resp;
  },

  // Cron: mini bot — her 15 dakikada calisir, 4h mum kapanislarinda sinyal arar
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runBot(env).then(log => console.log("bot:", log)).catch(e => console.error("bot fail", e)));
    ctx.waitUntil(auditBot(env).then(log => console.log("audit:", log)).catch(e => console.error("audit fail", e)));
    ctx.waitUntil(dailyReport(env).then(log => console.log("daily:", log)).catch(e => console.error("daily fail", e)));
    ctx.waitUntil(weeklyReport(env).then(log => console.log("weekly:", log)).catch(e => console.error("weekly fail", e)));
  },
};

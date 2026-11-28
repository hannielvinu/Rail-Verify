// RailVerify live demo — six synced screens.
// Server mode: state is shared through /api/demo/events (multi-device).
// Static mode: the same engine runs inside the page (no server needed).
import { createDemo } from "./demo-engine.mjs";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const wa = (s) => esc(s).replace(/\*([^*\n]+)\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
const rs = (n) => "₹" + Number(n).toLocaleString("en-IN");

const params = new URLSearchParams(location.search);
const single = params.get("screen");
const SCREENS = ["user1", "user2", "user3", "user4", "inspector", "vendor"];
const ui = { sheet: {}, scanning: {}, seenSms: {}, seenAlert: false, toasts: {} };
let S = null;
let first = true;

if (single) document.body.classList.add("single");

let local = null;
function flash(msg) {
  const g = $("#guide");
  if (g) g.insertAdjacentHTML("afterbegin", `<div class="err">${esc(msg)}</div>`);
}
async function act(action, payload = {}) {
  if (local) {
    try { local.handle(action, payload); } catch (e) { flash(e.message); }
    return;
  }
  const res = await fetch("/api/demo/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = await res.json();
  if (!res.ok) return flash(data.error || "Action failed");
  apply(data);
}

function connect() {
  const es = new EventSource("/api/demo/events");
  es.onmessage = (e) => apply(JSON.parse(e.data));
  es.onerror = () => {
    es.close();
    setTimeout(connect, 1500);
  };
}

function apply(next) {
  if (S && next.version < S.version && next.startedAt === S.startedAt) return;
  if (S && next.startedAt !== S.startedAt) {
    Object.assign(ui, { sheet: {}, scanning: {}, seenSms: {}, seenAlert: false });
    first = true;
  }
  S = next;
  render();
  first = false;
}

/* ---------- shared pieces ---------- */
function statusBar(dark) {
  const t = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  return `<div class="sbar ${dark ? "dark" : ""}"><span>${t}</span><span class="notch"></span><span>📶 5G 🔋</span></div>`;
}

function billCard(bill, small) {
  if (!bill) return "";
  return `<div class="bill ${small ? "small" : ""}">
    <div class="bill-h">IRCTC CATERING<br><small>Pantry Car · Train ${esc(bill.train)}</small></div>
    <div class="bill-row"><span>Bill No</span><b>${esc(bill.billId)}</b></div>
    <div class="bill-row"><span>Date</span><span>${esc(bill.date)} ${esc(bill.time)}</span></div>
    <div class="bill-row"><span>Coach/Seat</span><span>${esc(bill.coach)}/${esc(bill.seat)}</span></div>
    <div class="bill-row"><span>Vendor</span><span>${esc(bill.vendorId)}</span></div>
    <div class="bill-row"><span>Licence</span><span>${esc(bill.licence)}</span></div>
    <div class="bill-sep"></div>
    ${bill.lines.map((l) => `<div class="bill-row"><span>${esc(l.name)} ×${l.qty}</span><span>${rs(l.price * l.qty)}</span></div>`).join("")}
    <div class="bill-sep"></div>
    <div class="bill-row total"><span>TOTAL</span><span>${rs(bill.total)}</span></div>
    <div class="bill-f">Thank you · Happy journey</div>
  </div>`;
}

function smsList(list) {
  if (!list?.length) return "";
  return `<div class="sec-t">💬 Messages</div>${list
    .slice()
    .reverse()
    .map((m) => `<div class="sms"><div class="sms-h"><b>${esc(m.from)}</b><span>${esc(m.at)}</span></div>${esc(m.text)}</div>`)
    .join("")}`;
}

function toastFor(id, list) {
  const seen = ui.seenSms[id] ?? (first ? list.length : 0);
  if (list.length > seen) {
    const m = list.at(-1);
    ui.toasts[id] = { m, until: Date.now() + 9000 };
    setTimeout(render, 9100);
  }
  ui.seenSms[id] = list.length;
  const t = ui.toasts[id];
  if (!t || t.until < Date.now()) return "";
  return `<div class="toast"><div class="toast-h"><span class="toast-ic">✉</span><b>${esc(t.m.from)}</b><span>now</span></div>${esc(t.m.text)}</div>`;
}

function verdictCard(v) {
  const bad = v.overcharge > 0;
  return `<div class="verdict ${bad ? "bad" : "ok"}">
      <div class="v-tag">${bad ? "⚠ OVERCHARGED" : "✓ FAIR PRICE"}</div>
      <div class="v-amt">${bad ? `${rs(v.overcharge)} extra` : "Matches tariff"}</div>
      <div class="v-sub">Paid ${rs(v.total)} · Official ${rs(v.allowedTotal)}</div>
    </div>
    <table class="lines"><tr><th>Item</th><th>Paid</th><th>Official</th></tr>
      ${v.lines.map((l) => `<tr><td>${esc(l.name)} ×${l.qty}</td><td class="${l.extra > 0 ? "red" : ""}">${rs(l.charged)}</td><td>${rs(l.allowed)}</td></tr>`).join("")}
    </table>
    <ul class="checks">${v.checks.map((c) => `<li>✓ ${esc(c.text)}</li>`).join("")}</ul>`;
}

function patternMeter() {
  const n = S.cluster ? S.cluster.reports.length : S.reports.length;
  const t = S.threshold;
  const dots = Array.from({ length: Math.max(t, n) }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("");
  return `<div class="meter"><div class="dots">${dots}</div><span>${n}/${t} similar reports on train ${S.train.number}${S.cluster ? " · inspector alerted" : ""}</span></div>`;
}

function timeline(u) {
  const steps = [
    ["Bill verified", true],
    ["Reported anonymously", ["reported", "alerted", "refunded"].includes(u.stage)],
    [`Pattern reached (${S.threshold}+ passengers)`, !!S.cluster && ["alerted", "refunded"].includes(u.stage)],
    [`Inspector alerted${S.cluster ? " · " + S.cluster.station.name : ""}`, !!S.cluster && ["alerted", "refunded"].includes(u.stage)],
    ["Inspector verified on board", ["onboard", "resolved"].includes(S.cluster?.status) && ["alerted", "refunded"].includes(u.stage)],
    ["Refund credited", u.stage === "refunded"],
  ];
  return `<ol class="tl">${steps.map(([t, d]) => `<li class="${d ? "done" : ""}">${esc(t)}</li>`).join("")}</ol>`;
}

function gallerySheet(u) {
  if (!ui.sheet[u.id]) return "";
  return `<div class="sheet-bg" data-act="close-sheet" data-user="${u.id}"></div>
  <div class="sheet"><div class="sheet-t">Choose bill photo</div>
    <div class="sheet-opts"><span>📷 Camera</span><span class="active">🖼 Gallery</span><span>📄 Files</span></div>
    <button class="thumb" data-act="pick" data-user="${u.id}">${billCard(S.bills[u.billId], true)}<span>IMG_bill_${esc(u.billId.slice(-4))}.jpg · just now</span></button>
  </div>`;
}

/* ---------- passenger: app ---------- */
function passengerApp(u) {
  const v = u.verification;
  let body = "";
  if (u.stage === "idle") {
    body = `<div class="hero"><div class="hero-ic">🧾</div><h3>Paid for food or water?</h3>
      <p>Upload the bill. RailVerify reads it, checks the official IRCTC tariff and protects you — no arguing needed.</p>
      <button class="btn big" data-act="open-sheet" data-user="${u.id}">📷 Upload bill</button>
      <div class="anon">🔒 You appear only as <b>${esc(u.alias)}</b></div></div>`;
  } else if (u.stage === "scanning") {
    body = `<div class="scan">${billCard(S.bills[u.billId])}<div class="scanline"></div></div>
      <ul class="steps"><li>Reading bill ID…</li><li>Matching train ${esc(S.train.number)} & vendor…</li><li>Comparing official tariff…</li></ul>`;
  } else {
    body = verdictCard(v);
    if (u.stage === "verified" && v.overcharge > 0) {
      body += `${patternMeter()}<div class="ask"><b>Report this overcharge anonymously?</b>
        <p>The vendor never sees who you are. If ${S.threshold} passengers report, the inspector at the next station is alerted automatically.</p>
        <div class="row"><button class="btn red" data-act="report" data-yes="1" data-user="${u.id}">Yes, report</button>
        <button class="btn ghost" data-act="report" data-yes="0" data-user="${u.id}">No</button></div></div>`;
    } else if (u.stage === "declined") {
      body += `<div class="note">Nothing reported. You can still report later during this journey.</div>
        <button class="btn red" data-act="report" data-yes="1" data-user="${u.id}">Report now</button>`;
    } else if (u.stage === "refunded") {
      body = `<div class="refund"><div class="big-ic">✅</div><h3>${rs(u.refund.amount)} refunded</h3>
        <p>Inspector verified the overcharge. Amount auto-debited from the vendor and credited to A/c ${esc(u.account)}.</p>
        <code>Ref ${esc(u.refund.txn)}</code></div>${timeline(u)}`;
    } else {
      body += patternMeter() + timeline(u);
    }
  }
  const notices = u.notices.length
    ? `<div class="sec-t">🔔 Updates</div>${u.notices.slice().reverse().map((n) => `<div class="notice"><span>${esc(n.at)}</span>${esc(n.text)}</div>`).join("")}`
    : "";
  return `${statusBar()}
    <div class="app-h"><div><b>RailVerify</b><small>${esc(S.train.number)} · ${esc(u.coach)}/${esc(u.seat)}</small></div><span class="pill">${esc(u.alias)}</span></div>
    <div class="body">${body}${notices}${smsList(u.sms)}</div>
    ${gallerySheet(u)}${toastFor(u.id, u.sms)}`;
}

/* ---------- passenger: WhatsApp ---------- */
function passengerWA(u) {
  const msgs = u.chat
    .map((m) => {
      if (m.image)
        return `<div class="msg me img">${billCard(S.bills[m.image], true)}<span class="ts">${esc(m.at)} ✓✓</span></div>`;
      if (m.verification && u.verification) {
        const v = u.verification;
        const lines = v.lines.map((l) => `• ${esc(l.name)} ×${l.qty}: paid ${rs(l.charged)}, official ${rs(l.allowed)}`).join("<br>");
        const ask =
          u.stage === "verified" && v.overcharge > 0
            ? `<div class="wa-btns"><button data-act="report" data-yes="1" data-user="${u.id}">✅ Yes, report</button><button data-act="report" data-yes="0" data-user="${u.id}">❌ No</button></div>`
            : "";
        return `<div class="msg bot">🔍 <b>Bill verified</b><br>🧾 ${esc(v.billId)} · 🚆 ${esc(v.train)} ${esc(v.trainName)}<br>💺 ${esc(v.coach)}/${esc(v.seat)} · Vendor ${esc(v.vendorId)}<br><br>${lines}<br><br>${
          v.overcharge > 0 ? `⚠️ <b>You were overcharged ${rs(v.overcharge)}</b>` : "✅ <b>Fair price</b>"
        }<br>📊 Similar reports on this train: <b>${v.similar}</b>${v.overcharge > 0 ? "<br><br>Can we report this anonymously?" : ""}<span class="ts">${esc(m.at)}</span>${ask}</div>`;
      }
      return `<div class="msg ${m.from === "me" ? "me" : "bot"}">${wa(m.text)}<span class="ts">${esc(m.at)}${m.from === "me" ? " ✓✓" : ""}</span></div>`;
    })
    .join("");
  const typing = u.stage === "scanning" ? `<div class="msg bot typing"><i></i><i></i><i></i></div>` : "";
  return `${statusBar(true)}
    <div class="wa-h"><span>←</span><div class="wa-av">R✓</div><div><b>RailVerify Bot <span class="tick">✔</span></b><small>${u.stage === "scanning" ? "typing…" : "Official business account"}</small></div></div>
    <div class="body wa-body">${msgs}${typing}</div>
    <div class="wa-in"><button data-act="open-sheet" data-user="${u.id}" ${u.stage !== "idle" ? "disabled" : ""}>📎</button><div class="wa-field">${u.stage === "idle" ? "Tap 📎 to send your bill photo" : "Message"}</div><button data-act="open-sheet" data-user="${u.id}" ${u.stage !== "idle" ? "disabled" : ""}>📷</button></div>
    ${gallerySheet(u)}${toastFor(u.id, u.sms)}${u.sms.length ? `<div class="wa-sms">${u.sms.map((m) => `<div class="sms"><div class="sms-h"><b>✉ ${esc(m.from)} · SMS</b><span>${esc(m.at)}</span></div>${esc(m.text)}</div>`).join("")}</div>` : ""}`;
}

function passenger(id) {
  const u = S.users[id];
  const sw =
    u.stage === "idle"
      ? `<div class="switch"><button class="${u.channel === "app" ? "on" : ""}" data-act="channel" data-ch="app" data-user="${id}">App</button><button class="${u.channel === "whatsapp" ? "on" : ""}" data-act="channel" data-ch="whatsapp" data-user="${id}">WhatsApp</button></div>`
      : `<div class="switch"><span class="on">${u.channel === "whatsapp" ? "WhatsApp" : "App"}</span></div>`;
  return {
    title: `${u.label}`,
    sub: `${u.coach}/${u.seat} · anonymous`,
    extra: sw,
    cls: u.channel === "whatsapp" ? "wa" : "",
    html: u.channel === "whatsapp" ? passengerWA(u) : passengerApp(u),
  };
}

/* ---------- inspector ---------- */
function inspector() {
  const c = S.cluster;
  const st = c ? c.station : S.position.next;
  let body;
  if (!c) {
    body = `<div class="calm"><div class="radar"></div><h3>Monitoring</h3><p>No pattern alerts. RailVerify routes alerts here automatically when ${S.threshold}+ passengers on an approaching train report the same vendor.</p></div>
      <div class="sec-t">Approaching ${esc(st.name)}</div>
      <div class="card"><b>${esc(S.train.number)} ${esc(S.train.name)}</b><br><small>ETA ${S.position.etaMin} min · km ${S.position.km}</small>
      <div class="meter small"><span>${S.reports.length} report(s) so far · below threshold</span></div></div>`;
  } else {
    const reps = c.reports.map((id) => S.reports.find((r) => r.id === id));
    const head = {
      alerted: `<div class="alert pulse"><b>🚨 AUTO-ALERT · Overcharging pattern</b><small>${esc(c.id)} · raised ${esc(c.raisedAt)}</small></div>`,
      acknowledged: `<div class="alert amber"><b>👮 Accepted · board at ${esc(c.station.code)}</b><small>Train arriving in ~${c.etaMin} min</small></div>`,
      onboard: `<div class="alert amber"><b>🔎 On board · verifying</b><small>${esc(c.id)}</small></div>`,
      resolved: `<div class="alert green"><b>✅ Resolved · refunds issued</b><small>Txn ${esc(c.txn)} at ${esc(c.resolvedAt)}</small></div>`,
      rejected: `<div class="alert grey"><b>Closed · not substantiated</b><small>No money moved</small></div>`,
    }[c.status];
    const btns = {
      alerted: `<button class="btn big" data-act="insp" data-a="ack">Accept & board at ${esc(c.station.code)}</button>`,
      acknowledged: `<button class="btn big" data-act="insp" data-a="board">🚆 Train arrived · start inspection</button>`,
      onboard: `<div class="sec-t">On-board evidence</div><ul class="checks">${c.evidence.map((e) => `<li>✓ ${esc(e)}</li>`).join("")}</ul>
        <button class="btn big green" data-act="insp" data-a="confirm">Confirm overcharge → instant refund</button>
        <button class="btn ghost" data-act="insp" data-a="reject">Not substantiated</button>`,
      resolved: `<div class="card">${rs(c.total)} debited from vendor ${esc(c.vendorId)} and credited to ${reps.length} passengers. Penalty strike recorded.</div>`,
      rejected: "",
    }[c.status];
    body = `${head}
      <div class="grid2">
        <div><small>Train</small><b>${esc(c.train)}</b></div><div><small>Coaches</small><b>${esc(c.coaches.join(", "))}</b></div>
        <div><small>Vendor</small><b>${esc(c.vendorId)}</b></div><div><small>Reports</small><b>${reps.length}</b></div>
        <div><small>Overcharge</small><b class="red">${rs(reps.reduce((s, r) => s + r.overcharge, 0))}</b></div><div><small>Board at</small><b>${esc(c.station.name)}</b></div>
      </div>
      <div class="sec-t">Anonymous reports</div>
      ${reps.map((r) => `<div class="rep"><span>${esc(r.alias)} · ${esc(r.coach)} · ${r.channel === "whatsapp" ? "WhatsApp" : "App"}</span><span>${esc(r.billId)}</span><b>+${rs(r.overcharge)}</b></div>`).join("")}
      ${btns}`;
  }
  const ins = c ? c.inspector : { name: "Insp. S. Kulkarni", role: "Chief Commercial Inspector", id: "CCI-NGP-03" };
  return {
    title: "Inspector",
    sub: `${st.name} (${st.code})`,
    cls: "insp",
    html: `${statusBar(true)}<div class="app-h dark"><div><b>RailVerify · Inspector</b><small>${esc(ins.name)} · ${esc(ins.id)}</small></div><span class="pill">${esc(st.code)}</span></div><div class="body">${body}</div>`,
  };
}

/* ---------- vendor ---------- */
function vendor() {
  const v = S.vendor;
  const stCls = { active: "ok", "under review": "amber", penalised: "bad" }[v.status] || "ok";
  const body = `<div class="wallet"><small>Settlement account ${esc(v.account)} · ${esc(v.upi)}</small><div class="bal">${rs(v.balance)}</div><span class="badge ${stCls}">${esc(v.status)}</span></div>
    ${v.notices.slice().reverse().map((n) => `<div class="notice ${n.text.startsWith("❌") ? "bad" : "warn"}"><span>${esc(n.at)}</span>${esc(n.text)}</div>`).join("")}
    <div class="sec-t">Official price card (display mandatory)</div>
    <div class="prices"><span>Veg Meal <b>₹80</b></span><span>Egg Meal <b>₹90</b></span><span>Veg Breakfast <b>₹40</b></span><span>Rail Neer 1L <b>₹14</b></span></div>
    <div class="sec-t">Today's POS bills</div>
    ${v.sales.map((s) => `<div class="rep"><span>${esc(s.billId)}</span><span>${esc(s.coach)}/${esc(s.seat)} · ${esc(s.time)}</span><b>${rs(s.total)}</b></div>`).join("")}
    ${smsList(v.sms)}`;
  return {
    title: "Vendor",
    sub: v.id,
    cls: "vend",
    html: `${statusBar()}<div class="app-h vendor"><div><b>IRCTC Vendor POS</b><small>${esc(v.name)} · ${esc(v.licence)}</small></div><span class="pill">${esc(S.train.number)}</span></div><div class="body">${body}</div>${toastFor("vendor", v.sms)}`,
  };
}

/* ---------- control bar ---------- */
function tracker() {
  const p = S.position;
  const r = S.train.route;
  const max = r.at(-1).km;
  const target = S.cluster?.station.code;
  return `<div class="tr-h"><b>🚆 ${esc(S.train.number)} ${esc(S.train.name)}</b><span>Live · km ${p.km} · next <b>${esc(p.next.name)}</b> in ${p.etaMin} min</span></div>
    <div class="tr-line"><div class="tr-fill" style="width:${(p.km / max) * 100}%"></div>
    ${r.map((s) => `<span class="tr-st ${s.code === target ? "target" : ""} ${s.km <= p.km ? "past" : ""}" style="left:${(s.km / max) * 100}%"><i></i><em>${esc(s.code)}</em></span>`).join("")}
    <span class="tr-train" style="left:${(p.km / max) * 100}%">🚆</span></div>`;
}

function guide() {
  const us = Object.values(S.users);
  const c = S.cluster;
  let step;
  if (c?.status === "resolved") step = "✅ Done — vendor auto-debited, every reporter credited instantly. Check the SBI SMS on each phone. Press Reset to run again.";
  else if (c?.status === "rejected") step = "Case closed as not substantiated — no money moved. Reset to run again.";
  else if (c?.status === "onboard") step = "Inspector: review on-board evidence → Confirm overcharge to trigger the instant refund.";
  else if (c?.status === "acknowledged") step = "Inspector: train reached the station → Start inspection.";
  else if (c) step = `🚨 Pattern detected! Inspector at ${c.station.name} alerted automatically. Inspector: Accept & board. (Passenger 4 can still report — it joins the case.)`;
  else {
    const nextU = us.find((u) => u.stage === "idle" || u.stage === "verified" || u.stage === "declined");
    step = nextU
      ? `${nextU.label} (${nextU.channel === "whatsapp" ? "WhatsApp bot" : "app"}): ${nextU.stage === "idle" ? "upload the bill" : "answer Report? Yes/No"} · ${S.reports.length}/${S.threshold} reports so far`
      : "Waiting for reports…";
  }
  const labels = ["Upload bill", "Tariff check", "Anonymous report", `Pattern (${S.threshold}+)`, "Inspector alerted", "On-board check", "Instant refund"];
  const anyVerified = us.some((x) => x.verification);
  let cur = 0;
  if (anyVerified) cur = 2;
  if (S.reports.length) cur = 2;
  if (c) cur = 4;
  if (c?.status === "acknowledged") cur = 4;
  if (c?.status === "onboard") cur = 5;
  if (c?.status === "resolved") cur = 7;
  if (c?.status === "rejected") cur = 5;
  const stepper = `<ol class="stepper">${labels
    .map((l, i) => `<li class="${i < cur ? "done" : i === cur ? "cur" : ""}"><i>${i < cur ? "✓" : i + 1}</i>${esc(l)}</li>`)
    .join("")}</ol>`;
  return `${stepper}<div class="next"><b>Next:</b> ${esc(step)}</div>`;
}

/* ---------- render ---------- */
function build(id) {
  if (id === "inspector") return inspector();
  if (id === "vendor") return vendor();
  return passenger(id);
}

let holding = false;
let pending = false;
document.addEventListener("pointerdown", () => (holding = true), true);
document.addEventListener("pointerup", () => setTimeout(() => {
  holding = false;
  if (pending) { pending = false; render(); }
}, 0), true);

function render() {
  if (!S) return;
  if (holding) { pending = true; return; }
  $("#tracker").innerHTML = tracker();
  const n = S.cluster ? S.cluster.reports.length : S.reports.length;
  $("#counter").innerHTML = `<b>${n}</b><span>/${S.threshold}<br>reports</span>`;
  $("#counter").className = "counter " + (S.cluster ? "hot" : "");
  $("#threshold").value = String(S.threshold);
  $("#guide").innerHTML = guide();
  const stage = $("#stage");
  const ids = single && SCREENS.includes(single) ? [single] : SCREENS;
  if (!stage.dataset.built) {
    stage.innerHTML =
      ids.map((id) => `<section class="phone-wrap" id="w-${id}"><div class="ph-label"></div><div class="phone"><div class="screen"></div></div></section>`).join("") +
      (single ? "" : `<section class="log-wrap"><div class="ph-label"><b>RailVerify engine · live log</b></div><div class="log" id="log"></div></section>`);
    stage.dataset.built = "1";
    $("#links").innerHTML = SCREENS.map((s) => `<a href="/demo?screen=${s}" target="_blank">${s}</a>`).join(" · ");
  }
  for (const id of ids) {
    const s = build(id);
    const wrap = $("#w-" + id);
    const label = `<b>${esc(s.title)}</b><small>${esc(s.sub)}</small>${s.extra || ""}`;
    const lab = $(".ph-label", wrap);
    if (lab.innerHTML !== label) lab.innerHTML = label;
    const screen = $(".screen", wrap);
    screen.className = "screen " + (s.cls || "");
    if (screen.dataset.html !== s.html) {
      const old = $(".body", screen);
      const atBottom = old && old.scrollHeight - old.scrollTop - old.clientHeight < 40;
      const top = old?.scrollTop || 0;
      const isNew = screen.dataset.html !== undefined && screen.dataset.html.length !== s.html.length;
      screen.innerHTML = s.html;
      screen.dataset.html = s.html;
      const body = $(".body", screen);
      const stageNow = S.users[id]?.stage || S.cluster?.status || "";
      const stageChanged = screen.dataset.stage !== stageNow;
      screen.dataset.stage = stageNow;
      if (body && stageChanged && !body.classList.contains("wa-body")) body.scrollTop = 0;
      else if (body) {
        if (body.classList.contains("wa-body") ? atBottom || !old || isNew : false) body.scrollTop = body.scrollHeight;
        else body.scrollTop = top;
      }
    }
    // flash a frame when something important happens
    wrap.classList.toggle("ring", (id === "inspector" && S.cluster?.status === "alerted") || (S.users[id]?.stage === "refunded"));
  }
  const log = $("#log");
  if (log) log.innerHTML = S.log.map((l) => `<div><span>${esc(l.at)}</span>${esc(l.text)}</div>`).join("");
  if (S.cluster && !ui.seenAlert && !first) beep();
  ui.seenAlert = !!S.cluster;
}

function beep() {
  try {
    const ctx = new AudioContext();
    [0, 0.25, 0.5].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.2);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.2);
    });
  } catch {}
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (!el || el.disabled) return;
  const user = el.dataset.user;
  switch (el.dataset.act) {
    case "open-sheet":
      ui.sheet[user] = true;
      return render();
    case "close-sheet":
      ui.sheet[user] = false;
      return render();
    case "pick":
      ui.sheet[user] = false;
      act("scan", { user });
      setTimeout(() => act("verify", { user }), 2600);
      return;
    case "report":
      return act("report", { user, yes: el.dataset.yes === "1" });
    case "channel":
      return act("channel", { user, channel: el.dataset.ch });
    case "insp":
      return act("inspector", { step: el.dataset.a });
  }
});
$("#reset").onclick = () => act("reset");
$("#threshold").onchange = (e) => act("threshold", { value: e.target.value });
setInterval(render, 30000);

async function boot() {
  if (!globalThis.RV_STATIC && !params.has("local")) {
    try {
      const r = await fetch("/api/demo/state");
      if (r.ok && (r.headers.get("content-type") || "").includes("json")) return connect();
    } catch {}
  }
  document.body.classList.add("static");
  local = createDemo();
  local.listen((snap) => apply(JSON.parse(JSON.stringify(snap))));
}

/* ---------- auto-play: runs the whole story hands-free ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let playing = false;
async function autoplay() {
  if (playing) return;
  playing = true;
  $("#play").textContent = "■ Playing…";
  try {
    await act("reset");
    await sleep(900);
    for (const u of ["user1", "user2", "user3", "user4"]) {
      document.getElementById("w-" + u)?.scrollIntoView({ behavior: "smooth", block: "center" });
      ui.sheet[u] = true;
      render();
      await sleep(1100);
      ui.sheet[u] = false;
      await act("scan", { user: u });
      await sleep(2600);
      await act("verify", { user: u });
      await sleep(2200);
      await act("report", { user: u, yes: true });
      await sleep(u === "user3" ? 3500 : 1600);
    }
    document.getElementById("w-inspector")?.scrollIntoView({ behavior: "smooth", block: "center" });
    for (const step of ["ack", "board", "confirm"]) {
      await sleep(2400);
      await act("inspector", { step });
    }
    await sleep(800);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } finally {
    playing = false;
    $("#play").textContent = "▶ Auto-play";
  }
}
$("#play").onclick = autoplay;
boot();

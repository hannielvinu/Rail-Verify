// RailVerify live demo engine: shared in-memory state for the six-screen
// prototype (4 passengers, inspector, vendor). Every screen subscribes to the
// same state over Server-Sent Events, so screens can run side by side on one
// laptop or on separate phones/laptops pointing at the same server.
import { createHash, randomBytes } from "node:crypto";

export const TRAIN = {
  number: "12622",
  name: "Tamil Nadu Express",
  from: "New Delhi",
  to: "MGR Chennai Central",
  // Stations with km markers along the route.
  route: [
    { code: "NDLS", name: "New Delhi", km: 0 },
    { code: "AGC", name: "Agra Cantt", km: 195 },
    { code: "GWL", name: "Gwalior", km: 313 },
    { code: "VGLJ", name: "Jhansi", km: 410 },
    { code: "BPL", name: "Bhopal Jn", km: 701 },
    { code: "NGP", name: "Nagpur Jn", km: 1090 },
    { code: "BPQ", name: "Balharshah", km: 1299 },
    { code: "BZA", name: "Vijayawada Jn", km: 1749 },
    { code: "MAS", name: "MGR Chennai Central", km: 2182 },
  ],
  startKm: 1010, // train is between Bhopal and Nagpur when the demo starts
  speedKmph: 92,
};

export const INSPECTORS = {
  BPL: { name: "Insp. R. Verma", role: "Chief Commercial Inspector", id: "CCI-BPL-07" },
  NGP: { name: "Insp. S. Kulkarni", role: "Chief Commercial Inspector", id: "CCI-NGP-03" },
  BPQ: { name: "Insp. A. Rao", role: "Travelling Ticket & Catering Inspector", id: "TCI-BPQ-11" },
  BZA: { name: "Insp. K. Naidu", role: "Chief Commercial Inspector", id: "CCI-BZA-02" },
  MAS: { name: "Insp. P. Selvam", role: "Chief Commercial Inspector", id: "CCI-MAS-05" },
};

export const TARIFF = {
  "VEG-MEAL": { name: "Standard Veg Meal (Mail/Express)", rate: 80 },
  "EGG-MEAL": { name: "Standard Egg Curry Meal", rate: 90 },
  "WATER-1L": { name: "Rail Neer 1 L", rate: 14 },
  "VEG-BF": { name: "Standard Veg Breakfast", rate: 40 },
};

export const VENDOR = {
  id: "V-12622-017",
  name: "Pantry Car Vendor #017",
  licence: "IRCTC/PC/NR/2026/0417",
  contractor: "Licensed pantry contractor · 12622",
  account: "XX9930",
  upi: "vendor017@sbi",
  openingBalance: 25000,
};

export const THRESHOLD = 3;

const USERS = [
  { id: "user1", label: "Passenger 1", coach: "S4", seat: "23", account: "XX4821", channel: "app",
    items: [{ code: "VEG-MEAL", qty: 1, price: 150 }] },
  { id: "user2", label: "Passenger 2", coach: "S4", seat: "41", account: "XX7710", channel: "app",
    items: [{ code: "VEG-MEAL", qty: 1, price: 150 }, { code: "WATER-1L", qty: 1, price: 20 }] },
  { id: "user3", label: "Passenger 3", coach: "S5", seat: "12", account: "XX2093", channel: "whatsapp",
    items: [{ code: "VEG-MEAL", qty: 2, price: 140 }] },
  { id: "user4", label: "Passenger 4", coach: "S5", seat: "57", account: "XX5562", channel: "whatsapp",
    items: [{ code: "WATER-1L", qty: 2, price: 25 }, { code: "VEG-BF", qty: 1, price: 70 }] },
];

const clock = (d = new Date()) =>
  d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
const dateStr = (d = new Date()) =>
  d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Kolkata" }).replace(/ /g, "-");
const ref = (p) => p + randomBytes(3).toString("hex").toUpperCase();
const anon = (seed) => "#" + createHash("sha256").update(seed).digest("hex").slice(0, 4).toUpperCase();

export function createDemo() {
  let state;
  const listeners = new Set();

  function reset() {
    const salt = randomBytes(4).toString("hex");
    const startedAt = Date.now();
    const users = {};
    const bills = {};
    USERS.forEach((u, i) => {
      const billId = `RV${TRAIN.number}${String(4410 + i * 37)}`;
      const lines = u.items.map((it) => ({
        ...it,
        name: TARIFF[it.code].name,
        official: TARIFF[it.code].rate,
      }));
      const total = lines.reduce((s, l) => s + l.price * l.qty, 0);
      bills[billId] = {
        billId,
        train: TRAIN.number,
        coach: u.coach,
        seat: u.seat,
        vendorId: VENDOR.id,
        licence: VENDOR.licence,
        date: dateStr(),
        time: clock(new Date(startedAt - (40 - i * 6) * 60000)),
        lines,
        total,
        owner: u.id,
      };
      users[u.id] = {
        ...u,
        alias: "Passenger " + anon(u.id + salt),
        billId,
        stage: "idle", // idle → scanning → verified → reported | declined → alerted → refunded
        verification: null,
        sms: [],
        chat: [
          { from: "bot", at: clock(), text: "👋 Namaste! I'm *RailVerify Bot*.\nSend a photo of your food/water bill and I'll check it against the official IRCTC tariff in seconds.\n\n🔒 Your identity stays anonymous." },
        ],
        notices: [],
      };
    });
    state = {
      version: 1,
      startedAt,
      threshold: THRESHOLD,
      train: TRAIN,
      vendor: {
        ...VENDOR,
        balance: VENDOR.openingBalance,
        status: "active",
        sms: [],
        notices: [],
        sales: Object.values(bills).map((b) => ({ billId: b.billId, coach: b.coach, seat: b.seat, time: b.time, total: b.total })),
      },
      users,
      bills,
      reports: [],
      cluster: null,
      inspector: null,
      log: [{ at: clock(), text: `Demo started · Train ${TRAIN.number} ${TRAIN.name} running live` }],
    };
    publish();
  }

  function trainPosition() {
    const hrs = (Date.now() - state.startedAt) / 3600000;
    // Demo time runs 6x faster so the train visibly moves on stage.
    const km = Math.min(TRAIN.startKm + hrs * 6 * TRAIN.speedKmph, TRAIN.route.at(-1).km);
    const nextIdx = TRAIN.route.findIndex((s) => s.km > km);
    const next = TRAIN.route[nextIdx === -1 ? TRAIN.route.length - 1 : nextIdx];
    const prev = TRAIN.route[Math.max(0, (nextIdx === -1 ? TRAIN.route.length : nextIdx) - 1)];
    const etaMin = Math.max(0, Math.round(((next.km - km) / TRAIN.speedKmph) * 60));
    return { km: Math.round(km), prev, next, etaMin, progress: km / TRAIN.route.at(-1).km, lat: null };
  }

  function snapshot() {
    return { ...state, position: trainPosition(), now: Date.now() };
  }

  function publish() {
    state.version++;
    const data = `data: ${JSON.stringify(snapshot())}\n\n`;
    for (const res of listeners) res.write(data);
  }

  function log(text) {
    state.log.unshift({ at: clock(), text });
    state.log = state.log.slice(0, 40);
  }

  function user(id) {
    const u = state.users[id];
    if (!u) throw Object.assign(new Error("Unknown passenger."), { status: 404 });
    return u;
  }

  function verify(id) {
    const u = user(id);
    const bill = state.bills[u.billId];
    const pos = trainPosition();
    const lines = bill.lines.map((l) => ({
      ...l,
      charged: l.price * l.qty,
      allowed: l.official * l.qty,
      extra: (l.price - l.official) * l.qty,
    }));
    const overcharge = lines.reduce((s, l) => s + Math.max(0, l.extra), 0);
    const v = {
      billId: bill.billId,
      train: bill.train,
      trainName: TRAIN.name,
      coach: bill.coach,
      seat: bill.seat,
      vendorId: bill.vendorId,
      licence: bill.licence,
      date: bill.date,
      time: bill.time,
      lines,
      total: bill.total,
      allowedTotal: lines.reduce((s, l) => s + l.allowed, 0),
      overcharge,
      checks: [
        { ok: true, text: `Bill ID ${bill.billId} found in vendor POS registry` },
        { ok: true, text: `Train ${bill.train} running today · now near ${pos.prev.name}` },
        { ok: true, text: `Vendor licence ${bill.licence} active` },
        { ok: true, text: "Items matched to Railway Board tariff" },
      ],
      verdict: overcharge > 0 ? "overcharged" : "fair",
      similar: state.reports.filter((r) => r.train === bill.train && r.vendorId === bill.vendorId).length,
    };
    u.verification = v;
    u.stage = "verified";
    log(`${u.alias} (${u.channel === "whatsapp" ? "WhatsApp" : "App"}) verified bill ${bill.billId}: ${overcharge > 0 ? `₹${overcharge} overcharge` : "fair price"}`);
    if (u.channel === "whatsapp") {
      u.chat.push({ from: "me", at: clock(), image: bill.billId });
      u.chat.push({ from: "bot", at: clock(), verification: true });
    }
    publish();
    return v;
  }

  function report(id, yes) {
    const u = user(id);
    if (!u.verification) throw Object.assign(new Error("Verify a bill first."), { status: 400 });
    if (["reported", "alerted", "refunded"].includes(u.stage)) return;
    if (u.channel === "whatsapp")
      u.chat.push({ from: "me", at: clock(), text: yes ? "✅ Yes, report it" : "❌ No, thanks" });
    if (!yes) {
      u.stage = "declined";
      if (u.channel === "whatsapp")
        u.chat.push({ from: "bot", at: clock(), text: "Okay 👍 Nothing was reported. You can still type *REPORT* any time during this journey." });
      log(`${u.alias} chose not to report`);
      return publish();
    }
    const v = u.verification;
    const r = {
      id: ref("RPT-"),
      user: id,
      alias: u.alias,
      channel: u.channel,
      train: v.train,
      coach: v.coach,
      vendorId: v.vendorId,
      billId: v.billId,
      overcharge: v.overcharge,
      at: clock(),
    };
    state.reports.push(r);
    u.stage = "reported";
    const matching = state.reports.filter((x) => x.train === r.train && x.vendorId === r.vendorId);
    log(`Report ${r.id} filed anonymously · ${matching.length}/${state.threshold} similar reports on ${r.train} for ${r.vendorId}`);
    if (u.channel === "whatsapp")
      u.chat.push({ from: "bot", at: clock(), text: `📝 Report *${r.id}* filed anonymously.\n\n📊 Similar reports on train ${r.train} for this vendor: *${matching.length}*${matching.length < state.threshold ? `\nWhen ${state.threshold} passengers report the same pattern, the inspector at the next station is alerted automatically.` : ""}\n\nYou don't need to argue with anyone. We'll handle it. 🙏` });

    if (state.cluster) {
      // Alert already raised: attach this report to the open case.
      state.cluster.reports.push(r.id);
      state.cluster.total += r.overcharge;
      notifyAlerted(u);
      log(`${r.id} attached to open case ${state.cluster.id}`);
    } else if (matching.length >= state.threshold) {
      raiseAlert(matching);
    }
    publish();
  }

  function notifyAlerted(u) {
    const c = state.cluster;
    u.stage = "alerted";
    const msg = `🚨 Pattern confirmed: ${c.reports.length} passengers reported vendor ${c.vendorId}. ${c.inspector.name} at ${c.station.name} has been alerted (ETA ${c.etaMin} min). Stay seated — no need to argue.`;
    u.notices.push({ at: clock(), text: msg });
    if (u.channel === "whatsapp") u.chat.push({ from: "bot", at: clock(), text: msg });
  }

  function raiseAlert(matching) {
    const pos = trainPosition();
    // If the train is about to reach the next station, route to the one after.
    const idx = TRAIN.route.findIndex((s) => s.code === pos.next.code);
    const station = pos.etaMin < 8 && TRAIN.route[idx + 1] ? TRAIN.route[idx + 1] : pos.next;
    const inspector = INSPECTORS[station.code] || INSPECTORS.NGP;
    const etaMin = Math.max(1, Math.round(((station.km - pos.km) / TRAIN.speedKmph) * 60));
    state.cluster = {
      id: ref("CASE-"),
      train: matching[0].train,
      vendorId: matching[0].vendorId,
      coaches: [...new Set(matching.map((m) => m.coach))],
      reports: matching.map((m) => m.id),
      total: matching.reduce((s, m) => s + m.overcharge, 0),
      station,
      inspector,
      etaMin,
      raisedAt: clock(),
      trainKm: pos.km,
      status: "alerted", // alerted → acknowledged → onboard → resolved | rejected
      evidence: [],
    };
    state.inspector = { ...inspector, station };
    for (const m of matching) notifyAlerted(user(m.user));
    state.vendor.notices.push({ at: clock(), text: `⚠️ ${matching.length} anonymous overcharge reports received for your sales on ${matching[0].train}. A railway inspector will verify at ${station.name}. Display the official price card.` });
    state.vendor.status = "under review";
    log(`🚨 AUTO-ALERT ${state.cluster.id}: ${matching.length} matching reports → ${inspector.name}, ${station.name} (ETA ${etaMin} min, train at km ${pos.km})`);
  }

  function inspector(action) {
    const c = state.cluster;
    if (!c) throw Object.assign(new Error("No active alert."), { status: 400 });
    if (action === "ack" && c.status === "alerted") {
      c.status = "acknowledged";
      c.ackAt = clock();
      log(`${c.inspector.name} acknowledged ${c.id} and will board at ${c.station.code}`);
      for (const r of c.reports) {
        const u = state.users[state.reports.find((x) => x.id === r).user];
        const msg = `👮 ${c.inspector.name} accepted your case ${c.id} and will board at ${c.station.name}.`;
        u.notices.push({ at: clock(), text: msg });
        if (u.channel === "whatsapp") u.chat.push({ from: "bot", at: clock(), text: msg });
      }
    } else if (action === "board" && c.status === "acknowledged") {
      c.status = "onboard";
      c.evidence = [
        `Vendor ${c.vendorId} located in pantry car, licence ${VENDOR.licence}`,
        `${c.reports.length} bill IDs matched with vendor POS records`,
        "Vendor's price card shows ₹150 for Veg Meal (official ₹80)",
        `Coaches ${c.coaches.join(", ")} spot-checked`,
      ];
      log(`${c.inspector.name} boarded at ${c.station.code} and is verifying vendor ${c.vendorId}`);
    } else if (action === "confirm" && c.status === "onboard") {
      settle();
    } else if (action === "reject" && ["onboard", "acknowledged"].includes(c.status)) {
      c.status = "rejected";
      state.vendor.status = "active";
      log(`${c.inspector.name} marked ${c.id} as not substantiated`);
      for (const r of c.reports) {
        const u = state.users[state.reports.find((x) => x.id === r).user];
        const msg = `ℹ️ Case ${c.id}: the inspector could not substantiate the overcharge. No money was moved.`;
        u.notices.push({ at: clock(), text: msg });
        if (u.channel === "whatsapp") u.chat.push({ from: "bot", at: clock(), text: msg });
      }
    } else return;
    publish();
  }

  function settle() {
    const c = state.cluster;
    const txn = ref("RVS");
    const reps = c.reports.map((id) => state.reports.find((x) => x.id === id));
    const total = reps.reduce((s, r) => s + r.overcharge, 0);
    c.status = "resolved";
    c.resolvedAt = clock();
    c.txn = txn;
    c.total = total;
    state.vendor.balance -= total;
    state.vendor.status = "penalised";
    state.vendor.sms.push({
      at: clock(),
      from: "SBIUPI",
      text: `Dear Customer, your A/c ${VENDOR.account} is debited by INR ${total.toFixed(2)} on ${dateStr()} towards RailVerify refund settlement ${txn} (Case ${c.id}, ${reps.length} passengers). Avl Bal INR ${state.vendor.balance.toFixed(2)}. -SBI`,
    });
    state.vendor.notices.push({ at: clock(), text: `❌ Case ${c.id} confirmed by ${c.inspector.name}. ₹${total} auto-debited and refunded to ${reps.length} passengers. Compliance strike 1/3 recorded.` });
    for (const r of reps) {
      const u = state.users[r.user];
      u.stage = "refunded";
      u.refund = { amount: r.overcharge, txn, at: clock() };
      u.sms.push({
        at: clock(),
        from: "SBIUPI",
        text: `Dear Customer, your A/c ${u.account} is credited with INR ${r.overcharge.toFixed(2)} on ${dateStr()} by RailVerify Refund (Ref ${txn}). Overcharge on train ${r.train} bill ${r.billId} verified by Railway Inspector. -SBI`,
      });
      const msg = `✅ Justice served! Inspector confirmed the overcharge. ₹${r.overcharge} has been refunded to your account ${u.account}. Ref ${txn}`;
      u.notices.push({ at: clock(), text: msg });
      if (u.channel === "whatsapp") u.chat.push({ from: "bot", at: clock(), text: msg });
    }
    log(`✅ ${c.id} resolved · ₹${total} debited from ${VENDOR.id} and credited to ${reps.length} passengers (txn ${txn})`);
  }

  function setChannel(id, channel) {
    const u = user(id);
    if (u.stage !== "idle") return;
    u.channel = channel === "whatsapp" ? "whatsapp" : "app";
    publish();
  }

  function scanning(id) {
    const u = user(id);
    if (u.stage === "idle") {
      u.stage = "scanning";
      if (u.channel === "whatsapp") u.chat.push({ from: "me", at: clock(), image: u.billId });
      publish();
    }
  }

  function handle(action, payload = {}) {
    switch (action) {
      case "reset": return reset();
      case "scan": return scanning(payload.user);
      case "verify": {
        const u = user(payload.user);
        if (u.channel === "whatsapp" && u.chat.at(-1)?.image) u.chat.pop();
        return verify(payload.user);
      }
      case "report": return report(payload.user, !!payload.yes);
      case "inspector": return inspector(payload.step);
      case "channel": return setChannel(payload.user, payload.channel);
      case "threshold": {
        const t = Math.max(2, Math.min(4, Number(payload.value) || THRESHOLD));
        state.threshold = t;
        return publish();
      }
      default:
        throw Object.assign(new Error("Unknown demo action."), { status: 400 });
    }
  }

  function subscribe(res) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    listeners.add(res);
    res.on("close", () => listeners.delete(res));
  }

  // Keep the train moving on every screen.
  const ticker = setInterval(() => {
    if (listeners.size) publish();
  }, 5000);
  ticker.unref?.();

  reset();
  return { handle, subscribe, snapshot, close: () => clearInterval(ticker) };
}

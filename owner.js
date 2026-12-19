var OWNER_UID = "xHYOt1BqnRXvweFTd98zYQ1PuBJ2";

var firebaseConfig = {
    apiKey: "AIzaSyBupRlote48_0GtaelL_a13uYUfFPhCWbE",
    authDomain: "douri-app-63918.firebaseapp.com",
    projectId: "douri-app-63918",
    storageBucket: "douri-app-63918.firebasestorage.app",
    messagingSenderId: "653080780726",
    appId: "1:653080780726:web:4f2b3421b905e65af9ab17"
};

// A separate, named Firebase app keeps the owner's login completely independent from
// the doctors' login (they share the same site, and the default app shares one session).
var ownerApp = null;
for (var i = 0; i < firebase.apps.length; i++) {
    if (firebase.apps[i].name === "owner") ownerApp = firebase.apps[i];
}
if (!ownerApp) {
    ownerApp = firebase.initializeApp(firebaseConfig, "owner");
}
var db = ownerApp.firestore();
var auth = ownerApp.auth();

var licenses = [];
var codes = [];
var selection = { gen: "180", renew: "365" };
var DAYS_LABELS = { 180: "6 أشهر", 365: "سنة", 730: "سنتان", 1095: "3 سنوات" };

function $(id) { return document.getElementById(id); }

function escapeHtml(v) {
    return String(v == null ? "" : v)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function pad(n) { return n < 10 ? "0" + n : String(n); }

function fmtDate(ms) {
    var d = new Date(ms);
    return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate());
}

function daysLeftOf(ms) { return Math.ceil((ms - Date.now()) / 86400000); }

function daysLabel(d) { return DAYS_LABELS[d] || (d + " يوم"); }

function copyText(text, btn) {
    var done = function() {
        if (!btn) return;
        var old = btn.getAttribute("data-label") || btn.textContent;
        btn.setAttribute("data-label", old);
        btn.textContent = "✓ تم";
        setTimeout(function() { btn.textContent = old; }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function() {});
    } else {
        var ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); done(); } catch (e) {}
        document.body.removeChild(ta);
    }
}

/* ---------- duration chips (6 months / 1y / 2y / 3y / custom) ---------- */
function initChips(group) {
    $(group + "Chips").addEventListener("click", function(e) {
        var btn = e.target.closest ? e.target.closest(".chip") : null;
        if (!btn) return;
        var chips = $(group + "Chips").querySelectorAll(".chip");
        for (var i = 0; i < chips.length; i++) chips[i].classList.remove("active");
        btn.classList.add("active");
        selection[group] = btn.getAttribute("data-days");
        $(group + "CustomBox").style.display = selection[group] === "custom" ? "block" : "none";
        if (selection[group] === "custom") $(group + "CustomDays").focus();
    });
}

function getSelectedDays(group, minDays) {
    var v = selection[group];
    if (v !== "custom") return parseInt(v, 10);
    var n = parseInt($(group + "CustomDays").value, 10);
    if (!(n >= minDays) || n > 3650) {
        alert("أدخل عدد أيام صحيحاً بين " + minDays + " و3650.");
        return null;
    }
    return n;
}

/* ---------- auth ---------- */
function ownerLogin() {
    $("loginMsg").textContent = "";
    var email = $("ownerEmail").value.trim();
    var pass = $("ownerPassword").value;
    if (!email || !pass) {
        $("loginMsg").textContent = "أدخل البريد وكلمة المرور.";
        return;
    }
    auth.signInWithEmailAndPassword(email, pass).catch(function() {
        $("loginMsg").textContent = "بيانات الدخول غير صحيحة.";
    });
}

function ownerLogout() {
    auth.signOut();
}

auth.onAuthStateChanged(function(user) {
    if (!user) {
        $("panel").style.display = "none";
        $("loginCard").style.display = "block";
        return;
    }
    if (user.uid !== OWNER_UID) {
        $("loginMsg").textContent = "هذا الحساب غير مخوّل.";
        auth.signOut();
        return;
    }
    $("loginCard").style.display = "none";
    $("panel").style.display = "block";
    $("ownerEmailLabel").textContent = user.email || "";
    loadLicenses();
    loadCodes();
});

/* ---------- registration codes ---------- */
function randomCode(len) {
    var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var bytes = new Uint8Array(len);
    window.crypto.getRandomValues(bytes);
    var out = "";
    for (var i = 0; i < len; i++) out += alphabet.charAt(bytes[i] & 31);
    return out;
}

function generateRegistrationCode() {
    var days = getSelectedDays("gen", 7);
    if (days === null) return;
    var code = randomCode(12);
    var btn = $("genBtn");
    btn.disabled = true;
    db.collection("activationCodes").doc(code).set({
        used: false,
        days: days,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    }).then(function() {
        var box = $("genResult");
        box.style.display = "block";
        box.innerHTML = '<div>رمز تسجيل لمدة <b>' + escapeHtml(daysLabel(days)) + '</b></div>' +
            '<span class="big">' + escapeHtml(code) + '</span>' +
            '<button type="button" class="chip" id="copyGenBtn" style="padding:10px 22px;">📋 نسخ</button>';
        $("copyGenBtn").onclick = function() { copyText(code, this); };
        loadCodes();
    }).catch(function(err) {
        console.error(err);
        alert("تعذر إنشاء الرمز. تأكد من القواعد المنشورة ومن حساب المالك.");
    }).then(function() {
        btn.disabled = false;
    });
}

/* ---------- renew license ---------- */
function normalizeLicenseCode(v) {
    var c = String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (c.length !== 12) return null;
    return c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8);
}

function setRenewMsg(text, kind) {
    var el = $("renewMsg");
    el.textContent = text || "";
    el.className = "msg" + (kind ? " " + kind : "");
}

function renewLicense() {
    setRenewMsg("");
    var code = normalizeLicenseCode($("renewCode").value);
    if (!code) {
        setRenewMsg("كود الترخيص غير صالح (12 حرفاً مثل ABCD-EFGH-JKLM).", "err");
        return;
    }
    var days = getSelectedDays("renew", 1);
    if (days === null) return;

    var btn = $("renewBtn");
    btn.disabled = true;
    db.collection("licenses").where("licenseCode", "==", code).limit(1).get().then(function(snap) {
        if (snap.empty) {
            setRenewMsg("لم يتم العثور على ترخيص بهذا الكود.", "err");
            return;
        }
        var licDoc = snap.docs[0];
        var lic = licDoc.data() || {};
        var curMs = lic.expiresAt && lic.expiresAt.toMillis ? lic.expiresAt.toMillis() : 0;
        return db.collection("doctors").doc(licDoc.id).get().then(function(dSnap) {
            var name = dSnap.exists && dSnap.data() ? (dSnap.data().name || "-") : "-";
            var newMs = Math.max(Date.now(), curMs) + days * 86400000;
            var ok = confirm("تجديد ترخيص: " + name + "\nالمدة: " + daysLabel(days) +
                "\nينتهي بعد التجديد في: " + fmtDate(newMs) + "\n\nمتابعة؟");
            if (!ok) return;
            return licDoc.ref.update({
                expiresAt: firebase.firestore.Timestamp.fromMillis(newMs)
            }).then(function() {
                setRenewMsg("✓ تم تجديد ترخيص " + name + " لمدة " + daysLabel(days) + ". ينتهي في " + fmtDate(newMs) + ".", "okc");
                $("renewCode").value = "";
                loadLicenses();
            });
        });
    }).catch(function(err) {
        console.error(err);
        setRenewMsg("تعذر التجديد. تأكد من القواعد المنشورة ومن حساب المالك.", "err");
    }).then(function() {
        btn.disabled = false;
    });
}

/* ---------- licenses list ---------- */
function loadLicenses() {
    Promise.all([db.collection("licenses").get(), db.collection("doctors").get()]).then(function(res) {
        var names = {};
        res[1].forEach(function(d) { var x = d.data() || {}; names[d.id] = x.name || "-"; });
        licenses = [];
        res[0].forEach(function(d) {
            var x = d.data() || {};
            licenses.push({
                id: d.id,
                name: names[d.id] || "-",
                code: x.licenseCode || "-",
                ms: x.expiresAt && x.expiresAt.toMillis ? x.expiresAt.toMillis() : 0
            });
        });
        licenses.sort(function(a, b) { return a.ms - b.ms; });
        renderStats();
        renderLicenses();
    }).catch(function(err) { console.error(err); });
}

function renderStats() {
    var ok = 0, bad = 0, warn = 0;
    licenses.forEach(function(l) {
        var left = daysLeftOf(l.ms);
        if (left <= 0) bad++;
        else { ok++; if (left <= 30) warn++; }
    });
    $("stTotal").textContent = licenses.length;
    $("stOk").textContent = ok;
    $("stBad").textContent = bad;
    $("stWarn").textContent = warn;
}

function renderLicenses() {
    var q = ($("searchBox").value || "").trim().toLowerCase();
    var list = licenses.filter(function(l) {
        return !q || l.name.toLowerCase().indexOf(q) !== -1 || l.code.toLowerCase().indexOf(q) !== -1;
    });
    $("licCount").textContent = list.length;
    var html = "";
    list.forEach(function(l) {
        var left = daysLeftOf(l.ms);
        var state = left <= 0 ? "bad" : (left <= 30 ? "warn" : "");
        var badge = left <= 0 ? "منتهي" : (left <= 30 ? "ينتهي قريباً" : "فعّال");
        var pct = left <= 0 ? 0 : Math.min(100, Math.max(4, Math.round(left / 365 * 100)));
        var info = left <= 0
            ? "⏱ منتهي منذ " + Math.abs(left) + " يوم · 📅 " + fmtDate(l.ms)
            : "⏱ متبقي " + left + " يوم · 📅 " + fmtDate(l.ms);
        html += '<div class="item ' + state + '">' +
            '<div class="row1"><span class="badge">' + badge + '</span><span class="code">' + escapeHtml(l.code) + '</span></div>' +
            '<div class="name">👨‍⚕️ ' + escapeHtml(l.name) + '</div>' +
            '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
            '<div class="info">' + info + '</div>' +
            '<div class="acts">' +
            '<button type="button" class="a-ext" data-act="extend" data-id="' + escapeHtml(l.id) + '">⏰ تمديد</button>' +
            '<button type="button" class="a-copy" data-act="copy" data-id="' + escapeHtml(l.id) + '">📋 نسخ</button>' +
            '<button type="button" class="a-del" data-act="del" data-id="' + escapeHtml(l.id) + '">🗑️ حذف</button>' +
            '</div></div>';
    });
    $("licList").innerHTML = html || '<div class="empty">لا توجد تراخيص.</div>';
}

function findLicense(id) {
    for (var i = 0; i < licenses.length; i++) if (licenses[i].id === id) return licenses[i];
    return null;
}

function onLicenseAction(e) {
    var btn = e.target.closest ? e.target.closest("button[data-act]") : null;
    if (!btn) return;
    var lic = findLicense(btn.getAttribute("data-id"));
    if (!lic) return;
    var act = btn.getAttribute("data-act");
    if (act === "copy") {
        copyText(lic.code, btn);
    } else if (act === "extend") {
        $("renewCode").value = lic.code;
        setRenewMsg("اختر المدة ثم اضغط «تجديد الترخيص» لعيادة " + lic.name + ".");
        $("renewCode").scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (act === "del") {
        if (!confirm("حذف ترخيص " + lic.name + "؟\nستختفي عيادته من قائمة المرضى حتى يُنشأ له ترخيص جديد.")) return;
        db.collection("licenses").doc(lic.id).delete().then(loadLicenses).catch(function(err) {
            console.error(err);
            alert("تعذر الحذف.");
        });
    }
}

/* ---------- registration codes list ---------- */
function loadCodes() {
    db.collection("activationCodes").get().then(function(snap) {
        codes = [];
        snap.forEach(function(d) {
            var x = d.data() || {};
            codes.push({
                id: d.id,
                days: x.days,
                used: x.used === true,
                created: x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : 0
            });
        });
        codes.sort(function(a, b) { return b.created - a.created; });
        renderCodes();
    }).catch(function(err) { console.error(err); });
}

function renderCodes() {
    $("codeCount").textContent = codes.length;
    var html = "";
    codes.forEach(function(c) {
        html += '<div class="item ' + (c.used ? "used" : "") + '">' +
            '<div class="row1"><span class="badge">' + (c.used ? "مستخدم" : "جديد") + '</span>' +
            '<span class="code">' + escapeHtml(c.id) + '</span></div>' +
            '<div class="info">⏳ مدة الترخيص: ' + escapeHtml(c.days ? daysLabel(c.days) : "غير محددة") + '</div>' +
            '<div class="acts" style="grid-template-columns:1fr 1fr;">' +
            '<button type="button" class="a-copy" data-act="copy" data-id="' + escapeHtml(c.id) + '">📋 نسخ</button>' +
            '<button type="button" class="a-del" data-act="del" data-id="' + escapeHtml(c.id) + '">🗑️ حذف</button>' +
            '</div></div>';
    });
    $("codeList").innerHTML = html || '<div class="empty">لا توجد رموز.</div>';
}

function onCodeAction(e) {
    var btn = e.target.closest ? e.target.closest("button[data-act]") : null;
    if (!btn) return;
    var id = btn.getAttribute("data-id");
    var act = btn.getAttribute("data-act");
    if (act === "copy") {
        copyText(id, btn);
    } else if (act === "del") {
        if (!confirm("حذف هذا الرمز نهائياً؟")) return;
        db.collection("activationCodes").doc(id).delete().then(loadCodes).catch(function(err) {
            console.error(err);
            alert("تعذر الحذف.");
        });
    }
}

/* ---------- init ---------- */
initChips("gen");
initChips("renew");
$("licList").addEventListener("click", onLicenseAction);
$("codeList").addEventListener("click", onCodeAction);
$("searchBox").addEventListener("input", renderLicenses);

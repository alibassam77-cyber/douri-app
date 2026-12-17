var OWNER_UID = "xHYOt1BqnRXvweFTd98zYQ1PuBJ2";

var firebaseConfig = {
    apiKey: "AIzaSyBupRlote48_0GtaelL_a13uYUfFPhCWbE",
    authDomain: "douri-app-63918.firebaseapp.com",
    projectId: "douri-app-63918",
    storageBucket: "douri-app-63918.firebasestorage.app",
    messagingSenderId: "653080780726",
    appId: "1:653080780726:web:4f2b3421b905e65af9ab17"
};

if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
}
var db = firebase.firestore();
var auth = firebase.auth();

var foundLicenseId = null;
var foundLicenseExpiryMs = 0;

var DAYS_LABELS = { 180: "6 أشهر", 365: "سنة", 730: "سنتان", 1095: "3 سنوات" };

function escapeHtml(v) {
    return String(v == null ? "" : v)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function $(id) { return document.getElementById(id); }

function fmtDate(ms) { return new Date(ms).toLocaleDateString("en-GB"); }

function daysLabel(d) { return DAYS_LABELS[d] || (d + " يوم"); }

function copyText(text, btn) {
    var done = function() {
        if (!btn) return;
        var old = btn.textContent;
        btn.textContent = "تم النسخ";
        setTimeout(function() { btn.textContent = old; }, 1500);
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

function randomCode(len) {
    var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var bytes = new Uint8Array(len);
    window.crypto.getRandomValues(bytes);
    var out = "";
    for (var i = 0; i < len; i++) out += alphabet.charAt(bytes[i] & 31);
    return out;
}

function generateRegistrationCode() {
    var days = parseInt($("newCodeDays").value, 10);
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
        box.innerHTML = '<div class="owner-muted">رمز تسجيل لمدة ' + escapeHtml(daysLabel(days)) + ':</div>' +
            '<span class="owner-code">' + escapeHtml(code) + '</span> ' +
            '<button type="button" class="owner-btn light" id="copyGenBtn">نسخ</button>';
        $("copyGenBtn").onclick = function() { copyText(code, this); };
        loadCodes();
    }).catch(function(err) {
        console.error(err);
        alert("تعذر إنشاء الرمز. تأكد من القواعد المنشورة ومن حساب المالك.");
    }).then(function() {
        btn.disabled = false;
    });
}

function normalizeLicenseCode(v) {
    var c = String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (c.length !== 12) return null;
    return c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8);
}

function findLicenseByCode() {
    foundLicenseId = null;
    $("renewMsg").textContent = "";
    $("renewInfo").style.display = "none";
    $("renewActions").style.display = "none";

    var code = normalizeLicenseCode($("renewCode").value);
    if (!code) {
        $("renewMsg").textContent = "كود الترخيص غير صالح (12 حرفاً مثل ABCD-EFGH-JKLM).";
        return;
    }
    db.collection("licenses").where("licenseCode", "==", code).limit(1).get().then(function(snap) {
        if (snap.empty) {
            $("renewMsg").textContent = "لم يتم العثور على ترخيص بهذا الكود.";
            return;
        }
        var licDoc = snap.docs[0];
        var lic = licDoc.data();
        foundLicenseId = licDoc.id;
        foundLicenseExpiryMs = lic.expiresAt && lic.expiresAt.toMillis ? lic.expiresAt.toMillis() : 0;
        return db.collection("doctors").doc(licDoc.id).get().then(function(dSnap) {
            var name = dSnap.exists && dSnap.data() ? (dSnap.data().name || "-") : "-";
            var left = Math.ceil((foundLicenseExpiryMs - Date.now()) / 86400000);
            var state = left > 0 ? ("ساري - متبقي " + left + " يوم") : "منتهي";
            $("renewInfo").style.display = "block";
            $("renewInfo").innerHTML = 'الطبيب: <strong>' + escapeHtml(name) + '</strong><br>' +
                'ينتهي الترخيص: <strong>' + escapeHtml(fmtDate(foundLicenseExpiryMs)) + '</strong> (' + escapeHtml(state) + ')';
            $("renewActions").style.display = "flex";
        });
    }).catch(function(err) {
        console.error(err);
        $("renewMsg").textContent = "حدث خطأ أثناء البحث.";
    });
}

function renewLicense() {
    if (!foundLicenseId) return;
    var days = parseInt($("renewDays").value, 10);
    var base = Math.max(Date.now(), foundLicenseExpiryMs);
    var newMs = base + days * 86400000;
    var btn = $("renewBtn");
    btn.disabled = true;
    db.collection("licenses").doc(foundLicenseId).update({
        expiresAt: firebase.firestore.Timestamp.fromMillis(newMs)
    }).then(function() {
        $("renewMsg").textContent = "تم التجديد لمدة " + daysLabel(days) + ". الترخيص ينتهي الآن في " + fmtDate(newMs) + ".";
        $("renewMsg").style.color = "#166534";
        $("renewInfo").style.display = "none";
        $("renewActions").style.display = "none";
        $("renewCode").value = "";
        foundLicenseId = null;
        loadLicenses();
    }).catch(function(err) {
        console.error(err);
        $("renewMsg").style.color = "var(--danger)";
        $("renewMsg").textContent = "تعذر التجديد. تأكد من القواعد المنشورة ومن حساب المالك.";
    }).then(function() {
        btn.disabled = false;
    });
}

function loadLicenses() {
    Promise.all([db.collection("licenses").get(), db.collection("doctors").get()]).then(function(res) {
        var names = {};
        res[1].forEach(function(d) { var x = d.data() || {}; names[d.id] = x.name || "-"; });
        var rows = [];
        res[0].forEach(function(d) {
            var x = d.data() || {};
            var ms = x.expiresAt && x.expiresAt.toMillis ? x.expiresAt.toMillis() : 0;
            rows.push({ id: d.id, code: x.licenseCode || "-", ms: ms });
        });
        rows.sort(function(a, b) { return a.ms - b.ms; });
        var html = "";
        rows.forEach(function(r) {
            var left = Math.ceil((r.ms - Date.now()) / 86400000);
            var cls = left <= 0 ? "tag-bad" : (left <= 30 ? "tag-warn" : "tag-ok");
            var label = left <= 0 ? "منتهي" : ("متبقي " + left + " يوم");
            html += "<tr><td>" + escapeHtml(names[r.id] || "-") + '</td><td class="ltr">' + escapeHtml(r.code) +
                "</td><td>" + escapeHtml(fmtDate(r.ms)) + '</td><td class="' + cls + '">' + escapeHtml(label) + "</td></tr>";
        });
        $("licensesBody").innerHTML = html || '<tr><td colspan="4" class="owner-muted">لا توجد تراخيص بعد.</td></tr>';
    }).catch(function(err) { console.error(err); });
}

function loadCodes() {
    db.collection("activationCodes").get().then(function(snap) {
        var rows = [];
        snap.forEach(function(d) {
            var x = d.data() || {};
            var created = x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : 0;
            rows.push({ id: d.id, days: x.days, used: x.used === true, created: created });
        });
        rows.sort(function(a, b) { return b.created - a.created; });
        var html = "";
        rows.forEach(function(r) {
            html += '<tr><td class="ltr">' + escapeHtml(r.id) + "</td><td>" + escapeHtml(r.days ? daysLabel(r.days) : "-") +
                '</td><td class="' + (r.used ? "tag-bad" : "tag-ok") + '">' + (r.used ? "مستخدم" : "جديد") + "</td>" +
                '<td><button type="button" class="owner-btn danger" style="padding:4px 10px;" data-code="' + escapeHtml(r.id) + '">حذف</button></td></tr>';
        });
        $("codesBody").innerHTML = html || '<tr><td colspan="4" class="owner-muted">لا توجد رموز.</td></tr>';
        var btns = $("codesBody").querySelectorAll("button[data-code]");
        for (var i = 0; i < btns.length; i++) {
            btns[i].onclick = function() { deleteCode(this.getAttribute("data-code")); };
        }
    }).catch(function(err) { console.error(err); });
}

function deleteCode(code) {
    if (!confirm("حذف هذا الرمز نهائياً؟")) return;
    db.collection("activationCodes").doc(code).delete().then(loadCodes).catch(function(err) {
        console.error(err);
        alert("تعذر الحذف.");
    });
}

/* Defensive patches for the legacy, no-build browser app. Loaded after script.js/admin.js. */
(function () {
    "use strict";

    function text(tag, value, className) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        node.textContent = value == null ? "" : String(value);
        return node;
    }

    function button(label, className, action) {
        var node = text("button", label, className);
        node.type = "button";
        node.addEventListener("click", action);
        return node;
    }

    // Render user-provided strings as text, never as executable HTML.
    window.renderDoctorsGrid = function (doctors) {
        var grid = document.getElementById("doctorsList") || document.getElementById("doctorsGrid");
        if (!grid) return;
        grid.replaceChildren();
        if (!Array.isArray(doctors) || !doctors.length) {
            grid.appendChild(text("p", t("no_results")));
            return;
        }
        doctors.forEach(function (doc) {
            var card = document.createElement("article");
            card.className = "clinic-card";
            var heading = document.createElement("div");
            heading.className = "clinic-header";
            heading.appendChild(text("h3", getDoctorDisplayName(doc)));
            var status = getDoctorOverallStatus(doc);
            var badge = text("span", status.text, "badge " + status.badgeClass);
            heading.appendChild(badge);
            card.appendChild(heading);
            var specialty = getDoctorSpecialty(doc);
            if (specialty) card.appendChild(text("p", specialty, "specialty"));
            var actions = document.createElement("div");
            actions.className = "clinic-actions";
            actions.appendChild(button(t("choose_clinic_btn"), "btn-primary", function () {
                openClinicSelectionModal(doc.id);
            }));
            card.appendChild(actions);
            grid.appendChild(card);
        });
    };

    // Preserve clinic selection while safely rendering clinic/user content.
    window.openClinicSelectionModal = function (doctorId) {
        var doc = allDoctors.find(function (item) { return item.id === doctorId; });
        var modal = document.getElementById("clinicSelectionModal");
        var list = document.getElementById("clinicSelectionList");
        if (!doc || !modal || !list) return;
        selectedDoctor = doc;
        list.replaceChildren();
        (Array.isArray(doc.clinics) ? doc.clinics : []).forEach(function (clinic, idx) {
            var card = document.createElement("article");
            card.className = "clinic-card";
            var status = getClinicStatusInfo(clinic);
            card.appendChild(text("h3", getClinicDisplayName(clinic, idx)));
            card.appendChild(text("p", getClinicWorkingHoursText(clinic), "clinic-meta"));
            var location = getClinicLocationText(clinic);
            if (location) card.appendChild(text("p", location, "clinic-meta"));
            card.appendChild(text("span", status.text, "badge " + status.badgeClass));
            var actions = document.createElement("div");
            actions.className = "clinic-actions";
            var book = button(t("book_now"), "btn-primary", function () {
                selectClinicAndOpenBooking(idx);
            });
            book.disabled = !status.canBook;
            actions.appendChild(book);
            var mapUrl = getClinicMapUrl(clinic);
            if (mapUrl) {
                var link = text("a", t("view_map"), "btn-outline");
                link.href = mapUrl;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                actions.appendChild(link);
            }
            card.appendChild(actions);
            list.appendChild(card);
        });
        modal.classList.remove("hidden");
    };

    // Capacity is derived from active bookings; the counter remains a monotonic ticket sequence.
    window.confirmBooking = function () {
        var name = (document.getElementById("bookingName") || {}).value || "";
        var phone = (document.getElementById("bookingPhone") || {}).value || "";
        var date = selectedBookingDate || ((document.getElementById("bookingDate") || {}).value || "");
        name = name.trim();
        phone = phone.trim();
        if (!name) return alert(t("err_enter_patient_name"));
        if (!selectedDoctor || !selectedClinic || !date) return alert(t("err_select_valid_day"));
        var parts = date.split("-").map(Number);
        var chosen = new Date(parts[0], parts[1] - 1, parts[2]);
        var todayParts = getTodayStr().split("-").map(Number);
        var today = new Date(todayParts[0], todayParts[1] - 1, todayParts[2]);
        if (!Number.isFinite(chosen.getTime()) || chosen < today) return alert(t("err_select_valid_day"));

        var day = chosen.getDay();
        var clinic = selectedClinic;
        if (Array.isArray(clinic.workingDays) && clinic.workingDays.length && clinic.workingDays.indexOf(day) === -1) {
            return alert(t("err_select_valid_day"));
        }
        if (clinic.isClosed === true || clinic.isOnBreak === true) return alert(t("err_clinic_closed_now"));

        var capacity = getDailyCapacityForClinic(clinic);
        var doctorRef = db.collection("doctors").doc(selectedDoctor.id);
        var queueQuery = db.collection("bookings").where("doctorId", "==", selectedDoctor.id)
            .where("clinicIndex", "==", selectedClinicIndex).where("date", "==", date);
        var newRef = db.collection("bookings").doc();
        db.runTransaction(function (tx) {
            return Promise.all([tx.get(doctorRef), tx.get(queueQuery)]).then(function (results) {
                var doctorSnap = results[0], queueSnap = results[1];
                if (!doctorSnap.exists) throw new Error("CLINIC_NOT_FOUND");
                var doctor = doctorSnap.data() || {};
                var clinics = Array.isArray(doctor.clinics) ? doctor.clinics.slice() : [];
                var target = clinics[selectedClinicIndex];
                if (!target || target.isClosed === true || target.isOnBreak === true) throw new Error("CLINIC_CLOSED");
                if (Array.isArray(target.workingDays) && target.workingDays.length && target.workingDays.indexOf(day) === -1) throw new Error("DAY_UNAVAILABLE");
                var active = [];
                var maxTicket = 0;
                queueSnap.forEach(function (snapshot) {
                    var data = snapshot.data() || {};
                    if (data.status !== "cancelled" && data.status !== "done") active.push(data);
                    maxTicket = Math.max(maxTicket, parseInt(data.ticketNumber, 10) || 0);
                });
                if (active.length >= capacity) throw new Error("QUOTA_FULL");
                var secretArray = new Uint32Array(4);
                if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(secretArray);
                else for (var i = 0; i < secretArray.length; i++) secretArray[i] = Math.floor(Math.random() * 0xffffffff);
                var secret = Array.from(secretArray).map(function (n) { return String(n % 1000).padStart(3, "0"); }).join("");
                var number = maxTicket + 1;
                var dailyCounters = Object.assign({}, target.dailyCounters || {});
                dailyCounters[date] = number;
                clinics[selectedClinicIndex] = Object.assign({}, target, { dailyCounters: dailyCounters, serialNumber: (parseInt(target.serialNumber, 10) || 0) + 1 });
                var payload = {
                    doctorId: selectedDoctor.id, doctorName: selectedDoctor.name || "", doctorNameEn: selectedDoctor.nameEn || "",
                    specialty: selectedDoctor.specialty || "", specialtyEn: selectedDoctor.specialtyEn || "",
                    clinicIndex: selectedClinicIndex, clinicName: target.clinicName || "", clinicNameEn: target.clinicNameEn || "",
                    city: target.city || "", street: target.street || "", landmark: target.landmark || "",
                    startTime: target.startTime || "09:00", endTime: target.endTime || "17:00",
                    serviceTime: parseInt(target.serviceTime, 10) || 10, date: date, patientName: name, patientPhone: phone,
                    ticketNumber: number, serialNumber: (parseInt(target.serialNumber, 10) || 0) + 1,
                    secretCode: secret, status: "waiting", createdAt: firebase.firestore.FieldValue.serverTimestamp()
                };
                tx.update(doctorRef, { clinics: clinics });
                tx.set(newRef, payload);
                return { bookingId: newRef.id, secretCode: secret };
            });
        }).then(function (result) {
            saveBookingToLocalStorage(result.bookingId, result.secretCode);
            closeModal(); updateActiveBookingBanner(); openTicketView(result.bookingId);
        }).catch(function (err) {
            console.error(err);
            if (err.message === "QUOTA_FULL") alert(t("err_daily_quota_full"));
            else if (err.message === "DAY_UNAVAILABLE") alert(t("err_select_valid_day"));
            else if (err.message === "CLINIC_CLOSED" || err.message === "CLINIC_NOT_FOUND") alert(t("err_clinic_closed_now"));
            else alert(t("err_booking_failed"));
        });
    };

    // Cancellation does not decrement the ticket sequence. Quota is computed from active bookings above,
    // so cancelling an earlier ticket cannot create duplicate ticket numbers.
    window.cancelCurrentTicket = function () {
        if (!currentTicketBookingId || !confirm(t("confirm_cancel_booking"))) return;
        var id = currentTicketBookingId;
        db.collection("bookings").doc(id).update({ status: "cancelled" }).then(function () {
            removeBookingFromLocalStorage(id);
            alert(t("booking_cancelled"));
            goBackToSearch();
        }).catch(function (err) { console.error(err); alert(t("err_cancel_booking")); });
    };

    // Keep ticket metrics live, but do not claim a future-day booking is being served.
    window.attachTicketQueueAndDoctorListeners = function (booking) {
        if (unsubscribeTicketQueue) unsubscribeTicketQueue();
        if (unsubscribeTicketDoctor) unsubscribeTicketDoctor();
        var queue = [];
        var clinic = null;
        var clinicIndex = parseInt(booking.clinicIndex, 10) || 0;
        function refresh() {
            var ahead = queue.filter(function (b) { return b.id !== booking.id && b.status !== "done" && b.status !== "cancelled" && (parseInt(b.ticketNumber, 10) || 0) < (parseInt(booking.ticketNumber, 10) || 1); }).length;
            var service = parseInt((clinic && clinic.serviceTime) || booking.serviceTime, 10) || 10;
            var start = (clinic && clinic.startTime) || booking.startTime || "09:00";
            var dateIsToday = booking.date === getTodayStr();
            var eta = parseMinutesFromHHMM(start);
            var etaTotal = (eta == null ? 540 : eta) + ahead * service;
            var hh = String(Math.floor((etaTotal % 1440) / 60)).padStart(2, "0");
            var mm = String(etaTotal % 60).padStart(2, "0");
            var el = document.getElementById("peopleAhead"); if (el) el.textContent = String(ahead);
            el = document.getElementById("waitTime"); if (el) el.textContent = String(ahead * service);
            el = document.getElementById("etaTime"); if (el) el.textContent = hh + ":" + mm;
            var started = dateIsToday && parseMinutesFromHHMM(start) <= (new Date().getHours() * 60 + new Date().getMinutes());
            var serving = booking.status === "serving";
            var myTurn = serving || (dateIsToday && started && ahead === 0 && booking.status !== "done" && booking.status !== "cancelled");
            var status = document.getElementById("ticketStatus");
            if (status) {
                if (booking.status === "done") { status.className = "badge badge-closed"; status.textContent = t("booking_done"); }
                else if (booking.status === "cancelled") { status.className = "badge badge-closed"; status.textContent = t("booking_cancelled"); }
                else if (myTurn) { status.className = "badge badge-open"; status.textContent = t("status_your_turn"); }
                else { status.className = "badge badge-break"; status.textContent = booking.date !== getTodayStr() ? t("status_upcoming") : (ahead === 1 ? t("status_one_left") : t("status_waiting")); }
            }
            var countdown = document.getElementById("appointmentCountdown");
            if (countdown) {
                var dateParts = String(booking.date || "").split("-").map(Number);
                var timeParts = String(start).split(":").map(Number);
                var etaDate = new Date(dateParts[0], dateParts[1] - 1, dateParts[2], timeParts[0] || 0, (timeParts[1] || 0) + ahead * service);
                var secs = Math.max(0, Math.floor((etaDate.getTime() - Date.now()) / 1000));
                if (booking.status === "serving" || myTurn) secs = 0;
                countdown.textContent = [Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60].map(function (v) { return String(v).padStart(2, "0"); }).join(":");
            }
        }
        unsubscribeTicketQueue = db.collection("bookings").where("doctorId", "==", booking.doctorId).where("clinicIndex", "==", clinicIndex).where("date", "==", booking.date).onSnapshot(function (snap) {
            queue = []; snap.forEach(function (d) { var item = d.data(); item.id = d.id; queue.push(item); }); refresh();
        });
        if (booking.doctorId) unsubscribeTicketDoctor = db.collection("doctors").doc(booking.doctorId).onSnapshot(function (snap) {
            if (snap.exists) clinic = (snap.data().clinics || [])[clinicIndex] || null; refresh();
        });
        refresh();
        if (ticketCountdownInterval) clearInterval(ticketCountdownInterval);
        ticketCountdownInterval = setInterval(refresh, 1000);
    };

    // Clinic indexes are positional in the legacy schema. Reindex surviving bookings when a clinic is removed.
    window.deleteCurrentClinic = function () {
        var clinic = getSelectedClinicObject();
        var phrase = ((document.getElementById("deleteClinicConfirmInput") || {}).value || "").trim();
        if (!currentDoctorId || !clinic || !currentDoctorData || phrase !== "إحذف العيادة") return alert(t("err_delete_phrase_mismatch"));
        var removed = selectedClinicIndex;
        var oldClinics = currentDoctorData.clinics.slice();
        var nextClinics = oldClinics.filter(function (_, idx) { return idx !== removed; });
        var query = db.collection("bookings").where("doctorId", "==", currentDoctorId).where("clinicIndex", ">=", removed);
        query.get().then(function (snap) {
            var docs = snap.docs.slice();
            function processChunk(offset) {
                if (offset >= docs.length) return Promise.resolve();
                var batch = db.batch();
                docs.slice(offset, offset + 400).forEach(function (doc) {
                    var idx = parseInt(doc.data().clinicIndex, 10);
                    if (idx === removed) batch.delete(doc.ref);
                    else if (idx > removed) batch.update(doc.ref, { clinicIndex: idx - 1 });
                });
                return batch.commit().then(function () { return processChunk(offset + 400); });
            }
            return processChunk(0).then(function () {
                return db.collection("doctors").doc(currentDoctorId).update({ clinics: nextClinics });
            });
        }).then(function () {
            currentDoctorData.clinics = nextClinics; selectedClinicIndex = 0;
            closeEditClinicModal(); populateClinicSelector(); alert(t("msg_clinic_deleted"));
        }).catch(function (err) { console.error(err); alert(t("err_delete_clinic_failed")); });
    };
})();

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Kanpur Tourism Assistant — Senior-Engineer Client Controller
const PLACE_ALIASES = {
  "Kanpur Zoo": "Allen Forest Zoo",
  "Blue World": "Blue World Theme Park",
  "Ganga Barrage": "Ganga Barrage (Lav Kush)",
  "Valmiki Ashram": "Bithoor (Valmiki Ashram)",
  "Bithoor": "Bithoor (Valmiki Ashram)",
};

let allApiPlaces = [];
let tripStops = [];
let currentModalPlace = null;
let compareList = [];
let onlyOpenNow = false;
let onlyFreeEntry = false;
let savedFavs = JSON.parse(localStorage.getItem("kanpur_favs") || "[]");
let chatHistory = [];
let mapInstance = null;
let mapMarkers = null;

function showToast(msg) {
  let toast = document.getElementById("appToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "appToast";
    toast.className = "app-toast";
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toast.classList.remove("show"), 3000);
}

function formatAiText(raw) {
  const escaped = (raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
}

// 1. Dark Mode Toggle (persisted)
const darkModeBtn = document.getElementById("darkModeBtn");
if (localStorage.getItem("kanpur_dark") === "1") {
  document.body.classList.add("dark-mode");
}
darkModeBtn?.addEventListener("click", () => {
  document.body.classList.toggle("dark-mode");
  localStorage.setItem("kanpur_dark", document.body.classList.contains("dark-mode") ? "1" : "0");
});

// 1b. Live Kanpur IST Time & Visiting Window Pulse Strip
function updateCityPulse() {
  const pulseEl = document.getElementById("liveCityPulse");
  if (!pulseEl) return;
  const now = new Date();
  const istTime = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    weekday: "short",
  }).format(now);
  const istHour = Number(
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      hour12: false,
    }).format(now)
  );
  const isMonday = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
  }).format(now).toLowerCase().startsWith("mon");

  let windowTip = "Evening Ganga Aarti &amp; Barrage Breeze";
  if (istHour >= 5 && istHour < 11) windowTip = "Morning Darshan &amp; Quiet Park Walks";
  else if (istHour >= 11 && istHour < 16) windowTip = "Heritage Landmarks &amp; Indoor Museums";
  else if (istHour >= 21 || istHour < 5) windowTip = "Plan Tomorrow's Morning Circuit";

  const monNote = isMonday ? " · Note: Zoo &amp; Museum closed Mondays" : "";
  pulseEl.innerHTML = `✦ <strong>Kanpur Live (${istTime}):</strong> ${windowTip}${monNote}`;
}

// 2. Load Places Metadata, Sync Card Info from Single Source of Truth (places.json), & Init Map
async function initBackendData() {
  try {
    const res = await fetch("/api/places");
    const data = await res.json();
    allApiPlaces = data.places || [];
    syncCardsFromPlacesJson();
    const syncEl = document.getElementById("liveSyncStatus");
    const verified = allApiPlaces[0]?.last_verified;
    if (syncEl && verified) {
      syncEl.textContent = `Auto-synced • Verified ${verified}`;
    }
    const openCount = allApiPlaces.filter((p) => p.crowd_prediction?.crowd_level !== "Closed").length;
    const closedCount = allApiPlaces.length - openCount;
    const sumEl = document.getElementById("cityOpenSummary");
    if (sumEl && allApiPlaces.length) {
      sumEl.textContent = `● ${openCount} Open Now · ${closedCount} Closed`;
    }
  } catch (e) {
    allApiPlaces = [];
  }
  initMap();
  loadSavedItineraries();
}

function findApiPlace(cardName) {
  const target = (PLACE_ALIASES[cardName] || cardName).toLowerCase();
  return allApiPlaces.find(
    (p) => p.name.toLowerCase() === target || p.name.toLowerCase().includes(target)
  );
}

function syncCardsFromPlacesJson() {
  document.querySelectorAll("#placesGrid .destination-card").forEach((card) => {
    const matched = findApiPlace(card.dataset.name);
    if (!matched) return;

    // Sync timings & entry fee dynamically from places.json
    const metaPs = card.querySelectorAll(".destination-meta p");
    if (metaPs.length >= 2) {
      metaPs[0].innerHTML = `<span>VISITING HOURS</span>${matched.timings}`;
      metaPs[1].innerHTML = `<span>ENTRY</span>${matched.entry_fee}`;
    }

    if (!matched.crowd_prediction) return;
    const pred = matched.crowd_prediction;
    card.dataset.visitScore = pred.visit_score;
    const wrap = card.querySelector(".card-image-wrap");
    if (wrap) {
      let badge = wrap.querySelector(".live-crowd-badge");
      if (!badge) {
        badge = document.createElement("span");
        wrap.appendChild(badge);
      }
      const cls =
        pred.crowd_level === "High" || pred.crowd_level === "Closed"
          ? "crowd-high"
          : pred.crowd_level === "Moderate"
          ? "crowd-mod"
          : "crowd-low";
      badge.className = `live-crowd-badge ${cls}`;
      badge.textContent = `${pred.crowd_level} Crowd • ${pred.visit_score}%`;
    }
  });
}

// Live Sync Button -> POST /api/sync-places
document.getElementById("syncLiveBtn")?.addEventListener("click", async () => {
  const btn = document.getElementById("syncLiveBtn");
  const prev = btn.textContent;
  btn.textContent = "Syncing...";
  btn.disabled = true;
  try {
    const res = await fetch("/api/sync-places", { method: "POST" });
    const data = await res.json();
    const fresh = await fetch("/api/places");
    const freshData = await fresh.json();
    allApiPlaces = freshData.places || [];
    syncCardsFromPlacesJson();
    showToast(
      data.mode === "gemini-live-search"
        ? `Live-synced ${data.updated_count} places via Google Search (${data.last_verified})`
        : `Verified & stored ${data.updated_count} places in places.json (${data.last_verified})`
    );
  } catch (e) {
    showToast("Sync failed — check server connection.");
  } finally {
    btn.textContent = prev;
    btn.disabled = false;
  }
});

function initMap() {
  const mapEl = document.getElementById("kanpurMap");
  if (!mapEl) return;
  if (typeof L === "undefined") {
    mapEl.innerHTML = `<div style="padding:28px;text-align:center;color:var(--muted);">Interactive map requires an internet connection for OpenStreetMap tiles.</div>`;
    return;
  }
  try {
    mapInstance = L.map("kanpurMap").setView([26.4799, 80.3219], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(mapInstance);
    mapMarkers = L.layerGroup().addTo(mapInstance);
    syncMapWithVisibleCards();
    setTimeout(() => mapInstance?.invalidateSize(), 350);
  } catch (err) {
    mapEl.innerHTML = `<div style="padding:28px;text-align:center;color:var(--muted);">Map could not be initialized.</div>`;
  }
}

function syncMapWithVisibleCards() {
  if (!mapInstance || !mapMarkers) return;
  mapMarkers.clearLayers();
  const cards = Array.from(document.querySelectorAll("#placesGrid .destination-card")).filter(
    (c) => !c.classList.contains("hidden")
  );
  const bounds = [];
  cards.forEach((card) => {
    const lat = parseFloat(card.dataset.lat);
    const lng = parseFloat(card.dataset.lng);
    const name = card.dataset.name;
    if (!isNaN(lat) && !isNaN(lng)) {
      const m = L.marker([lat, lng]).bindPopup(
        `<strong>${name}</strong><br/><button onclick="showDetails('${name.replace(/'/g, "\\'")}')" style="margin-top:5px;padding:3px 8px;cursor:pointer;">Details</button>`
      );
      m.addTo(mapMarkers);
      bounds.push([lat, lng]);
    }
  });
  if (bounds.length > 1) mapInstance.fitBounds(bounds, { padding: [25, 25] });
}

document.getElementById("toggleMapBtn")?.addEventListener("click", () => {
  const wrap = document.getElementById("mapWrap");
  wrap.classList.toggle("hidden");
  if (!wrap.classList.contains("hidden") && mapInstance) {
    setTimeout(() => mapInstance.invalidateSize(), 200);
  }
});


function updateSavedCount() {
  const el = document.getElementById("savedCount");
  if (el) el.textContent = savedFavs.length;
}

function initFavoriteButtons() {
  document.querySelectorAll("#placesGrid .destination-card").forEach((card) => {
    const name = card.dataset.name;
    const wrap = card.querySelector(".card-image-wrap");
    if (!wrap || wrap.querySelector(".fav-btn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    const isSaved = savedFavs.includes(name);
    btn.className = `fav-btn${isSaved ? " saved" : ""}`;
    btn.title = isSaved ? "Remove from Saved" : "Save to Wishlist";
    btn.textContent = isSaved ? "♥" : "♡";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (savedFavs.includes(name)) {
        savedFavs = savedFavs.filter((x) => x !== name);
        btn.classList.remove("saved");
        btn.textContent = "♡";
        showToast(`Removed "${name}" from Saved`);
      } else {
        savedFavs.push(name);
        btn.classList.add("saved");
        btn.textContent = "♥";
        showToast(`♥ Saved "${name}" to your wishlist!`);
      }
      localStorage.setItem("kanpur_favs", JSON.stringify(savedFavs));
      updateSavedCount();
      if (activeCat === "saved") filterCards(document.getElementById("searchInput").value);
    });
    wrap.appendChild(btn);
  });
  updateSavedCount();
}

document.getElementById("surpriseBtn")?.addEventListener("click", () => {
  const openOnes = allApiPlaces.filter((p) => p.crowd_prediction?.crowd_level !== "Closed");
  const pool = openOnes.length ? openOnes : allApiPlaces;
  if (!pool.length) {
    showToast("Places are still loading...");
    return;
  }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  showToast(`🎲 Surprise Pick: ${pick.name}!`);
  showDetails(pick.name);
});

// 3. Category Filter Pills, Sort & Search
let activeCat = "all";
function filterCards(searchText = "") {
  const q = searchText.trim().toLowerCase();
  const cards = document.querySelectorAll("#placesGrid .destination-card");
  let visible = 0;

  cards.forEach((card) => {
    const cat = (card.dataset.cat || "").toLowerCase();
    const text = card.innerText.toLowerCase();
    const catOk = activeCat === "all" || (activeCat === "saved" ? savedFavs.includes(card.dataset.name) : cat === activeCat);
    const searchOk = !q || text.includes(q);
    const matched = findApiPlace(card.dataset.name);
    const openOk = !onlyOpenNow || (matched?.crowd_prediction?.crowd_level !== "Closed");
    const freeOk = !onlyFreeEntry || ((matched?.entry_fee || text).toLowerCase().includes("free"));
    const show = catOk && searchOk && openOk && freeOk;
    card.classList.toggle("hidden", !show);
    if (show) visible++;
  });

  document.getElementById("filterStatus").textContent = `Showing ${visible} of ${cards.length} destinations`;
  syncMapWithVisibleCards();
}

document.querySelectorAll("#categoryPills .filter-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    document.querySelectorAll("#categoryPills .filter-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    activeCat = pill.dataset.cat;
    filterCards(document.getElementById("searchInput").value);
  });
});

document.getElementById("sortSelect")?.addEventListener("change", (e) => {
  const grid = document.getElementById("placesGrid");
  const cards = Array.from(grid.querySelectorAll(".destination-card"));
  if (e.target.value === "visit") {
    cards.sort((a, b) => Number(b.dataset.visitScore || 0) - Number(a.dataset.visitScore || 0));
  } else {
    cards.sort((a, b) => a.dataset.name.localeCompare(b.dataset.name));
  }
  cards.forEach((c) => grid.appendChild(c));
});

async function runSmartAiSearch(queryText) {
  const q = (queryText || "").trim();
  const modal = document.getElementById("aiSearchModal");
  const box = document.getElementById("aiSearchBox");
  if (!q) {
    clearAiSearch();
    return;
  }

  const btn = document.getElementById("globalSearchBtn");
  const prevBtn = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Thinking...";
  }
  if (modal) {
    modal.style.display = "flex";
    modal.classList.add("open");
  }
  if (box) {
    box.innerHTML = `<div class="ai-search-loading">✨ Searching smart results for <strong>${escapeHtml(q)}</strong>...</div>`;
  }

  try {
    const res = await fetch("/api/smart-search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: q }),
    });
    const data = await res.json();
    const ids = new Set(data.matched_place_ids || []);
    const matchedPlaces = (data.matched_places && data.matched_places.length) ? data.matched_places : allApiPlaces.filter((p) => ids.has(p.place_id));
    const badge = data.mode === "gemini" ? "Gemini Live AI" : "Smart AI";

    let spotlightHtml = "";

    if (matchedPlaces.length > 0) {
      spotlightHtml = `<div class="ai-spotlight-grid">${matchedPlaces
        .map((p) => {
          const domCard = Array.from(document.querySelectorAll("#placesGrid .destination-card")).find(
            (c) => findApiPlace(c.dataset.name)?.place_id === p.place_id
          );
          const imgSrc = domCard?.querySelector("img.card-image")?.getAttribute("src") || "";
          const pred = p.crowd_prediction || {};
          return `
            <article class="place-card ai-spotlight-card">
              ${
                imgSrc
                  ? `<div class="card-image-wrap"><img class="card-image" src="${imgSrc}" alt="${escapeHtml(p.name)}"><span class="image-kicker">KANPUR · ${escapeHtml((p.category || "SPOT").toUpperCase())}</span></div>`
                  : ""
              }
              <div class="card-content">
                <span class="card-eyebrow">${escapeHtml(p.locality || "KANPUR")}</span>
                <h3>${escapeHtml(p.name)}</h3>
                <p class="card-description">${escapeHtml(p.description || "")}</p>
                <div class="destination-meta">
                  <p><span>VISITING HOURS</span>${escapeHtml(p.timings || "Open Daily")}</p>
                  <p><span>ENTRY</span>${escapeHtml(p.entry_fee || "Free")}</p>
                </div>
                ${
                  pred.crowd_level
                    ? `<p class="nearby-note"><strong>Crowd Now:</strong> ${escapeHtml(pred.crowd_level)} (${pred.visit_score}% Visit Score)</p>`
                    : ""
                }
                <div class="card-actions">
                  <button type="button" class="read-more-btn" onclick="clearAiSearch(); showDetails('${escapeHtml(p.name)}')">Discover More ↗</button>
                  <button type="button" class="ai-mini-btn add" onclick="addPlaceByIdToTrip(${p.place_id})">+ Trip</button>
                  <a class="map-btn" href="https://maps.google.com/?q=${encodeURIComponent(p.name + " Kanpur")}" target="_blank" rel="noopener noreferrer">View Map ↗</a>
                </div>
              </div>
            </article>`;
        })
        .join("")}</div>`;
    } else if (data.custom_place && data.custom_place.name) {
      const cp = data.custom_place;
      spotlightHtml = `
        <div class="ai-spotlight-grid">
          <article class="place-card ai-spotlight-card">
            <div class="card-content">
              <span class="card-eyebrow">✨ AI GENERATED PLACE · ${escapeHtml((cp.category || "EXPLORE").toUpperCase())}</span>
              <h3>${escapeHtml(cp.name)}</h3>
              <p class="nearby-note" style="margin-bottom:8px;"><strong>Location:</strong> ${escapeHtml(cp.locality || "India")}</p>
              <p class="card-description">${escapeHtml(cp.description || data.answer || "")}</p>
              <div class="destination-meta">
                <p><span>VISITING HOURS</span>${escapeHtml(cp.timings || "Check locally")}</p>
                <p><span>ENTRY</span>${escapeHtml(cp.entry_fee || "Varies")}</p>
              </div>
              ${cp.best_time ? `<p class="nearby-note"><strong>Best Time:</strong> ${escapeHtml(cp.best_time)}</p>` : ""}
              <div class="card-actions">
                <a class="map-btn" href="https://maps.google.com/?q=${encodeURIComponent(cp.name + " " + (cp.locality || ""))}" target="_blank" rel="noopener noreferrer">View Map ↗</a>
              </div>
            </div>
          </article>
        </div>`;
    }

    if (box) {
      box.innerHTML = `
        <div class="ai-search-head" style="padding-right:34px;">
          <span>✨ ${badge}</span>
        </div>
        ${data.answer ? `<p class="ai-search-text">${escapeHtml(data.answer)}</p>` : ""}
        ${spotlightHtml}
      `;
    }

    // Rest of the website stays 100% untouched behind the pop-up!
  } catch (err) {
    if (box) {
      box.innerHTML = `<p class="ai-search-text">Could not reach AI search right now. Please try again.</p>`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prevBtn;
    }
  }
}

function clearAiSearch() {
  const modal = document.getElementById("aiSearchModal");
  if (modal) {
    modal.style.display = "none";
    modal.classList.remove("open");
  }
}

document.getElementById("aiSearchModal")?.addEventListener("click", (e) => {
  if (e.target.id === "aiSearchModal") clearAiSearch();
});

document.getElementById("searchInput")?.addEventListener("input", (e) => {
  if (!e.target.value.trim()) {
    clearAiSearch();
  }
});
document.getElementById("searchInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runSmartAiSearch(e.target.value);
  }
});
document.getElementById("globalSearchBtn")?.addEventListener("click", () => {
  runSmartAiSearch(document.getElementById("searchInput").value);
});

// 4. Haversine GPS Nearby Search
document.getElementById("nearbyBtn")?.addEventListener("click", () => {
  const radius = document.getElementById("radiusSelect").value;
  const btn = document.getElementById("nearbyBtn");
  btn.textContent = "Locating...";

  const applyNearby = async (lat, lng, label) => {
    try {
      const res = await fetch(`/api/nearby?lat=${lat}&lng=${lng}&radius_km=${radius}`);
      const data = await res.json();
      const matchedNames = new Set((data.places || []).map((p) => p.name.toLowerCase()));
      const cards = document.querySelectorAll("#placesGrid .destination-card");
      let shown = 0;
      cards.forEach((card) => {
        const cname = (PLACE_ALIASES[card.dataset.name] || card.dataset.name).toLowerCase();
        const isNear = Array.from(matchedNames).some((m) => m.includes(cname) || cname.includes(m.split("(")[0].trim()));
        card.classList.toggle("hidden", !isNear);
        if (isNear) shown++;
      });
      document.getElementById("filterStatus").textContent = `Found ${shown} nearby spots within ${radius} km of ${label}`;
      syncMapWithVisibleCards();
      document.getElementById("places")?.scrollIntoView({ behavior: "smooth" });
      showToast(`Found ${shown} landmarks within ${radius} km`);
    } finally {
      btn.innerHTML = 'Nearby Me <span>◎</span>';
    }
  };

  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => applyNearby(pos.coords.latitude, pos.coords.longitude, "your GPS"),
      () => applyNearby(26.4499, 80.3319, "Kanpur Central")
    );
  } else {
    applyNearby(26.4499, 80.3319, "Kanpur Central");
  }
});


let cachedUserCoords = null;

function getPlaceStoryAndHistory(p) {
  const n = (p.name || "").toLowerCase();
  const stories = [
    {
      match: "jk temple",
      history: "Built in 1960 by the J.K. Trust (Singhania family), JK Temple is celebrated across North India for blending traditional Nagara-style marble shikharas with modern ventilated mandapas that stay naturally cool even in peak summer.",
      tips: ["👟 Footwear stand outside", "📸 Photography allowed in lawns", "🛺 10 min from Rawatpur Metro / Central"]
    },
    {
      match: "nana rao",
      history: "Named after 1857 freedom fighter Nana Sahib Peshwa, this historic park stands on the grounds of Bibighar from India's First War of Independence. Today its giant banyan trees, statues of Tatya Tope and Rani Lakshmibai, and walking tracks make it Kanpur's green civic heart.",
      tips: ["🌅 Best at 6–8 AM or 5–7 PM", "🏛️ See the 1857 memorial statues", "🚗 Phool Bagh parking nearby"]
    },
    {
      match: "bithoor",
      history: "Situated on a peaceful bend of the Ganga 22 km north of Kanpur, Bithoor is revered in the Ramayana as Maharishi Valmiki's ashram where Luv and Kush grew up. It was also Nana Sahib's 1857 headquarters, making it both spiritually sacred and historically pivotal.",
      tips: ["🌅 Sunrise & evening Ganga Aarti", "🛶 Boat rides at Brahmavart Ghat", "🚕 40–50 min drive from Central"]
    },
    {
      match: "ganga barrage",
      history: "Constructed across the Ganga (Lav Kush Barrage) to supply drinking water and connect Kanpur to Unnao, the wide promenade has become the city's favorite sunset and weekend hangout with cool river breezes and hot masala chai.",
      tips: ["🌇 Golden hour 5:00–6:45 PM", "☕ Famous for evening chai & bhutta", "🚗 Easy parking near barrage road"]
    },
    {
      match: "allen forest",
      history: "Opened in 1971 and named after British ICS officer Sir George Allen, Kanpur's zoo is one of the very few zoos in India built inside a natural forest rather than concrete enclosures, complete with a serene natural lake.",
      tips: ["👟 2–3 km walk — wear sneakers", "🚫 Closed on Mondays", "🎟️ Battery cart available inside"]
    },
    {
      match: "moti jheel",
      history: "Originally built during the British era as a rectangular drinking-water reservoir for the city, Moti Jheel was later surrounded by landscaped gardens, a musical fountain, and children's parks — now Kanpur's liveliest evening promenade.",
      tips: ["🎡 Evening musical fountain", "🍧 Kulfi & chaat stalls outside", "🚇 Near Moti Jheel Metro Station"]
    },
    {
      match: "memorial church",
      history: "Designed by Walter Granville and consecrated in 1875 in Lombardic Gothic red-brick style, All Souls' Memorial Church commemorates those who lost their lives during the 1857 Siege of Cawnpore. Its stained-glass windows and quiet gardens preserve 19th-century heritage.",
      tips: ["🤫 Maintain quiet inside", "🏛️ Look for Gothic arches & memorial tablets", "📍 Cantonment area"]
    },
    {
      match: "green park",
      history: "Established in 1945 on the banks of the Ganga, Green Park is one of India's oldest Test cricket venues and has hosted historic matches since 1952, including memorable victories by Indian legends.",
      tips: ["🏏 Check match/event days before visiting", "📍 Civil Lines near Ganga riverfront", "🚗 Easy auto access"]
    },
    {
      match: "jain glass",
      history: "Known locally as Kanch Ka Mandir, this dazzling Jain temple in Maheshwari Mohal features intricate Belgian stained glass, thousands of tiny mirror mosaics, and hand-painted glass murals depicting Jain philosophy.",
      tips: ["👗 Modest attire recommended", "🔦 Mirror work shines brightest in morning light", "🛍️ Near old market lanes"]
    },
    {
      match: "phool bagh",
      history: "Once known as Queen's Park during the colonial era, Phool Bagh's grand Indo-Saracenic Ganesh Shankar Vidyarthi Memorial hall and central lawns have hosted historic freedom-struggle rallies and civic gatherings for over a century.",
      tips: ["🏛️ Explore the heritage pavilion", "🍢 Walk to nearby Mall Road chaat", "📍 Central Kanpur"]
    },
    {
      match: "massacre ghat",
      history: "Historically called Satti Chaura Ghat, this quiet riverbank step witnessed one of the most dramatic chapters of the 1857 uprising. Today it stands as a solemn, reflective heritage ghat beside the Ganga.",
      tips: ["🌅 Best visited in morning daylight", "📜 Read the 1857 history plaque", "📍 Cantonment riverfront"]
    },
    {
      match: "iit kanpur",
      history: "Founded in 1959 with a consortium of top American universities, IIT Kanpur is renowned for pioneering India's computer science education and for its lush 1,050-acre modernist campus designed by Achyut Kanvinde.",
      tips: ["🪪 Carry valid photo ID for campus entry", "🌳 Peaceful cycling & green avenues", "📍 Kalyanpur side (Metro connected)"]
    },
    {
      match: "z square",
      history: "Opened in 2010 in the heart of Downtown Mall Road, Z Square Mall transformed Kanpur's retail skyline as one of North India's largest shopping, dining, and cinema destinations.",
      tips: ["❄️ Great afternoon break from heat", "🍽️ Multi-cuisine food court", "🚗 Basement parking available"]
    }
  ];

  const found = stories.find((s) => n.includes(s.match));
  if (found) return found;

  return {
    history: `${p.name} in ${p.locality} is a signature highlight of Kanpur's ${p.corridor || "heritage"} circuit. ${p.description}`,
    tips: [
      `⏰ Best time: ${p.best_time || "Morning or Evening"}`,
      `🎟️ Entry: ${p.entry_fee || "Check at gate"}`,
      `📍 Locality: ${p.locality || "Kanpur"}`
    ]
  };
}

function getNearestPlacesAndFood(p) {
  const nearest = allApiPlaces
    .filter((x) => x.place_id !== p.place_id && x.latitude && x.longitude)
    .map((x) => ({
      ...x,
      distKm: haversineKmClient(p.latitude, p.longitude, x.latitude, x.longitude),
    }))
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, 3);

  const cor = (p.corridor || "").toLowerCase();
  let foodTip = "Thaggu Ke Laddu & Banarsi Chaat on Mall Road";
  if (cor.includes("bithoor") || cor.includes("ganga")) {
    foodTip = "Hot Masala Chai & Bhutta at Ganga Barrage, or Satvik Thali near Bithoor Ghat";
  } else if (cor.includes("ecological") || cor.includes("swaroop")) {
    foodTip = "Badnam Kulfi, Swaroop Nagar Chaat & Lassi near Moti Jheel";
  } else if (cor.includes("heritage") || cor.includes("1857")) {
    foodTip = "Pehalwan Lassi, Makhan Malai (winter) & Birhana Road Mithai";
  }
  return { nearest, foodTip };
}

function updateLiveProximityUI(p, fallbackKm) {
  const box = document.getElementById("liveProximityBanner");
  if (!box) return;

  const renderCoords = (lat, lng) => {
    const km = haversineKmClient(lat, lng, p.latitude, p.longitude);
    const meters = Math.round(km * 1000);
    if (km <= 0.6) {
      box.classList.add("is-here");
      box.innerHTML = `
        <div>
          <strong>📍 You are right here! (~${meters} m away)</strong><br/>
          <small>On-Site Audio &amp; History Guide is ready — tap <strong>🎧 Listen to Story</strong> below!</small>
        </div>
        <span class="sent-badge">On-Site Mode</span>
      `;
    } else {
      const mins = Math.max(5, Math.round(km * 2.8));
      const autoFare = Math.round(30 + km * 12);
      const cabFare = Math.round(60 + km * 18);
      box.classList.remove("is-here");
      box.innerHTML = `
        <div>
          <strong>📍 ${km.toFixed(1)} km from your current location</strong> (~${mins} min)<br/>
          <small>Est. Auto: <strong>₹${autoFare}</strong> · Cab: <strong>₹${cabFare}</strong></small>
        </div>
        <a class="theme-toggle" href="https://www.google.com/maps/dir/?api=1&origin=${lat},${lng}&destination=${p.latitude},${p.longitude}" target="_blank" rel="noopener" style="text-decoration:none; font-size:11px;">Navigate ↗</a>
      `;
    }
  };

  if (cachedUserCoords) {
    renderCoords(cachedUserCoords.lat, cachedUserCoords.lng);
    return;
  }

  const centralText = fallbackKm
    ? `<strong>📏 ${fallbackKm} km from Kanpur Central</strong> (~${Math.max(8, Math.round(fallbackKm * 2.4))} min)`
    : `<strong>📍 Central Kanpur Landmark</strong>`;
  box.innerHTML = `
    <div>
      ${centralText}<br/>
      <small>Tap to measure exact km &amp; fare from where you are standing right now</small>
    </div>
    <button type="button" id="checkLiveGpsBtn" class="theme-toggle" style="font-size:11px;">📍 Measure From Me</button>
  `;
  document.getElementById("checkLiveGpsBtn")?.addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("GPS is not supported in this browser.");
      return;
    }
    const btn = document.getElementById("checkLiveGpsBtn");
    if (btn) btn.textContent = "Locating...";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        cachedUserCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        renderCoords(cachedUserCoords.lat, cachedUserCoords.lng);
      },
      () => {
        if (btn) btn.textContent = "📍 Measure From Me";
        showToast("Please allow Location access to see live distance from you.");
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  });
}

// 5. Rich Place Detail Modal (with Live Timing Edit -> PATCH /api/places/<id>)
window.showDetails = async function (placeName) {
  const modal = document.getElementById("placeModal");
  const titleEl = document.getElementById("modalTitle");
  const descEl = document.getElementById("modalDescription");
  const extraEl = document.getElementById("modalExtra");

  modal.style.display = "flex";
  titleEl.textContent = placeName;
  descEl.textContent = "Loading landmark details & visitor reviews...";
  extraEl.innerHTML = "";

  const matched = findApiPlace(placeName);
  if (!matched) {
    const card = Array.from(document.querySelectorAll(".destination-card")).find(
      (c) => c.dataset.name.toLowerCase() === placeName.toLowerCase()
    );
    descEl.textContent = card ? card.querySelector(".card-description")?.textContent : "Curated Kanpur landmark.";
    extraEl.innerHTML = `<div class="dl-modal-box"><strong>Tip:</strong> Ask the Kanpur Travel Assistant for timings, route tips, or nearby food spots!</div>`;
    return;
  }

  const res = await fetch(`/api/places/${matched.place_id}`);
  const data = await res.json();
  const p = data.place;
  const crowd = data.crowd_prediction;
  const similar = data.similar_places || [];
  const reviews = data.reviews || [];
  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${p.latitude},${p.longitude}`;

  const storyInfo = getPlaceStoryAndHistory(p);
  const nearInfo = getNearestPlacesAndFood(p);

  titleEl.textContent = p.name;
  descEl.textContent = p.description;

  extraEl.innerHTML = `
    <div id="liveProximityBanner" class="onsite-radar-card"></div>
    <div class="story-history-box">
      <h4>📜 Story, History &amp; On-Site Knowledge</h4>
      <p>${storyInfo.history}</p>
      <div class="story-tips-row">
        ${storyInfo.tips.map((t) => `<span>${t}</span>`).join("")}
      </div>
    </div>
    <div class="dl-modal-box">
      <strong>Live Footfall &amp; Timing:</strong> ${crowd.status} • <strong>${crowd.crowd_level} Crowd</strong> (${crowd.visit_score}% Visit Score)<br/>
      <small>${crowd.advice}${p.last_verified ? ` • Last Verified: ${p.last_verified}` : ""}</small>
    </div>
    <div class="modal-meta-grid">
      <div><strong>Address:</strong> ${p.address}</div>
      <div><strong>Timings:</strong> ${p.timings}</div>
      <div><strong>Closed On:</strong> ${p.closed_on}</div>
      <div><strong>Entry Fee:</strong> ${p.entry_fee}</div>
      <div><strong>From Kanpur Central:</strong> ${data.distance_from_central_km ? `${data.distance_from_central_km} km (~${Math.max(8, Math.round(data.distance_from_central_km * 2.4))} min drive)` : "Central Kanpur"}</div>
      <div><strong>Best Window:</strong> ${p.best_time || "Morning / Evening"}</div>
    </div>
    <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:16px;">
      <a class="read-more-btn" href="${mapsUrl}" target="_blank" rel="noopener">Open Google Maps Directions ↗</a>
      <button type="button" class="map-btn" style="padding:10px 14px;" onclick="addToTrip(${p.place_id}, '${p.name.replace(/'/g, "\\'")}')">+ Add to Trip Planner</button>
            <button type="button" id="listenStoryBtn" class="map-btn" style="padding:10px 14px;">🎧 Listen to Story</button>
    </div>

    <form id="editPlaceForm" class="review-form hidden" style="margin-bottom:16px; background:var(--paper); padding:12px;">
      <strong style="font-size:12px;">Update Visiting Hours & Entry Info</strong>
      <input id="updTimings" type="text" value="${p.timings}" placeholder="Visiting Hours">
      <input id="updClosed" type="text" value="${p.closed_on}" placeholder="Closed On">
      <input id="updFee" type="text" value="${p.entry_fee}" placeholder="Entry Fee">
      <button type="submit" class="read-more-btn">Save Update</button>
    </form>

    <div class="nearby-next-box">
      <strong style="font-size:12.5px;">🧭 Nearest Next Stops &amp; Local Food Nearby</strong>
      <div style="font-size:11.5px; color:var(--muted); margin-top:4px;">🍽️ <strong>Eat Nearby:</strong> ${nearInfo.foodTip}</div>
      <div class="nearby-next-grid">
        ${nearInfo.nearest.map((n) => `
          <button type="button" class="nearby-next-chip" onclick="showDetails('${n.name.replace(/'/g, "\'")}')">
            <strong>${n.name}</strong><br/>
            <span style="color:var(--muted);">${n.distKm.toFixed(1)} km away · ${n.entry_fee}</span>
          </button>
        `).join("")}
      </div>
    </div>

    <div>
      <strong style="font-size:12px;">You Might Also Enjoy:</strong>
      <div class="sim-chips">
        ${similar.map((s) => `<button type="button" class="sim-chip" onclick="showDetails('${s.name.replace(/'/g, "\\'")}')">${s.name} (${s.similarity_pct}% match)</button>`).join("")}
      </div>
    </div>
    <div>
      <strong style="font-size:13px;">Visitor Reviews (${reviews.length})</strong>
      <div style="margin-top:8px;">
        ${reviews.length ? reviews.map((r) => `
          <div class="review-item">
            <div style="display:flex; justify-content:space-between;">
              <strong>${r.reviewer_name} (${"★".repeat(r.rating)})</strong>
              <span class="sent-badge">${r.sentiment?.label || "Positive"} (${r.sentiment?.confidence || 90}%)</span>
            </div>
            <p style="margin:4px 0;">${r.comment}</p>
            <small style="color:var(--muted);">${r.date}</small>
          </div>
        `).join("") : `<p style="font-size:12px; color:var(--muted);">No reviews yet. Be the first!</p>`}
      </div>
      <form id="modalReviewForm" class="review-form">
        <strong style="font-size:12px;">Share Your Experience</strong>
        <input id="revName" type="text" placeholder="Your Name" required maxlength="80">
        <select id="revRating">
          <option value="5">5 Stars — Excellent</option>
          <option value="4">4 Stars — Very Good</option>
          <option value="3">3 Stars — Good</option>
          <option value="2">2 Stars — Fair</option>
          <option value="1">1 Star — Poor</option>
        </select>
        <textarea id="revComment" rows="2" placeholder="Share your experience..." required maxlength="500"></textarea>
        <button type="submit" class="read-more-btn">Submit Review</button>
      </form>
    </div>
  `;

  currentModalPlace = p;
  updateLiveProximityUI(p, data.distance_from_central_km);
  document.getElementById("listenStoryBtn")?.addEventListener("click", () => {
    toggleAudioStory(
      p.name,
      p.locality,
      `${storyInfo.history} Best time to visit is ${p.best_time}.`
    );
  });
  document.getElementById("savePostcardBtn")?.addEventListener("click", () => {
    generateKanpurPostcard(p.name, p.locality);
  });

  document.getElementById("editPlaceForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const updRes = await fetch(`/api/places/${p.place_id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timings: document.getElementById("updTimings").value,
        closed_on: document.getElementById("updClosed").value,
        entry_fee: document.getElementById("updFee").value,
      }),
    });
    if (updRes.ok) {
      const fresh = await fetch("/api/places");
      const freshData = await fresh.json();
      allApiPlaces = freshData.places || [];
      syncCardsFromPlacesJson();
      showToast("Details updated across the guide!");
      showDetails(p.name);
    }
  });

  document.getElementById("modalReviewForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const rPost = await fetch("/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        place_id: p.place_id,
        reviewer_name: document.getElementById("revName").value,
        rating: Number(document.getElementById("revRating").value),
        comment: document.getElementById("revComment").value,
      }),
    });
    if (rPost.ok) {
      showToast("Thank you! Your review has been posted.");
      showDetails(p.name);
    }
  });
};

document.querySelector("#placeModal .close-btn")?.addEventListener("click", () => {
  window.speechSynthesis?.cancel(); document.getElementById("placeModal").style.display = "none";
});
window.addEventListener("click", (e) => {
  const modal = document.getElementById("placeModal");
  if (e.target === modal) modal.style.display = "none";
});

// 6. Deep Learning Interest Recommender
document.getElementById("recommendBtn")?.addEventListener("click", async () => {
  const input = document.getElementById("mlInterest").value.trim();
  const container = document.getElementById("recommendationResults");
  if (!input) {
    container.innerHTML = `<div class="rec-card"><p>Please enter an interest such as <em>temples, 1857 history, nature,</em> or <em>family outings</em>.</p></div>`;
    return;
  }
  container.innerHTML = `<div class="rec-card"><p>Finding the best matches for you...</p></div>`;
  const res = await fetch("/api/dl-recommend", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ interest: input }),
  });
  const data = await res.json();
  const recs = data.recommendations || [];
  const badge = data.mode === "gemini" ? "Gemini Live AI" : "Smart AI";
  const summaryHtml = data.ai_summary
    ? `<div class="ai-search-box" style="grid-column:1 / -1; margin-top:0; margin-bottom:8px;">
         <div class="ai-search-head"><span>✨ ${badge} Recommendation</span></div>
         <p class="ai-search-text">${escapeHtml(data.ai_summary)}</p>
       </div>`
    : "";
  container.innerHTML = summaryHtml + recs.map((r) => `
    <article class="rec-card">
      <div class="rec-top">
        <span class="card-eyebrow">${escapeHtml((r.category || "kanpur").toUpperCase())}</span>
        <span class="rec-match">${r.match_pct || 90}% Match</span>
      </div>
      <h4>${escapeHtml(r.name)}</h4>
      <p class="card-description">${escapeHtml(r.description)}</p>
      <p style="font-size:11px; color:var(--muted); margin-bottom:10px;">
        <strong>Crowd Now:</strong> ${r.crowd_prediction?.crowd_level || "Moderate"} (${r.crowd_prediction?.visit_score || 85}% Visit Score) · <strong>Entry:</strong> ${escapeHtml(r.entry_fee || "Free")}
      </p>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="read-more-btn" onclick="showDetails('${r.name.replace(/'/g, "\\'")}')">Discover More ↗</button>
        <button type="button" class="ai-mini-btn add" onclick="addPlaceByIdToTrip(${r.place_id})">+ Trip</button>
      </div>
    </article>
  `).join("");
});

// 7. Human-Language Conversational AI Chatbot
const chatBtn = document.getElementById("chatbotBtn");
const chatWin = document.getElementById("chatWindow");
chatBtn?.addEventListener("click", () => {
  chatWin.classList.toggle("open");
});
document.getElementById("closeChat")?.addEventListener("click", () => {
  chatWin.classList.remove("open");
});
document.getElementById("clearChatBtn")?.addEventListener("click", () => {
  chatHistory = [];
  const body = document.getElementById("chatBody");
  if (body) {
    body.innerHTML = `<div class="chat-msg bot">Fresh chat started! ✨ Ask me anything about Kanpur's landmarks, ghats, food, or anything else on your mind!</div>`;
  }
});

async function sendChatPrompt(text) {
  const body = document.getElementById("chatBody");
  const uDiv = document.createElement("div");
  uDiv.className = "chat-msg user";
  uDiv.textContent = text;
  body.appendChild(uDiv);

  const bDiv = document.createElement("div");
  bDiv.className = "chat-msg bot typing-bubble";
  bDiv.innerHTML = `<span class="typing-dots"><span></span><span></span><span></span></span>`;
  body.appendChild(bDiv);
  body.scrollTop = body.scrollHeight;

  try {
    const res = await fetch("/api/ai-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: text, history: chatHistory }),
    });
    const data = await res.json();
    const reply = data.reply || data.error || "Unable to respond right now.";
    bDiv.classList.remove("typing-bubble");
    bDiv.innerHTML = formatAiText(reply);

    chatHistory.push({ role: "user", text });
    chatHistory.push({ role: "assistant", text: reply });
    if (chatHistory.length > 10) chatHistory = chatHistory.slice(-10);

    document.getElementById("aiModeLabel").textContent =
      data.mode === "gemini" ? "Online • Gemini AI" : "Online • Kanpur Mitra";
  } catch (err) {
    bDiv.classList.remove("typing-bubble");
    bDiv.textContent = "Oops, could not reach the server. Make sure python app.py is running!";
  }
  body.scrollTop = body.scrollHeight;
}

document.getElementById("sendBtn")?.addEventListener("click", () => {
  const inp = document.getElementById("userInput");
  const val = inp.value.trim();
  if (!val) return;
  inp.value = "";
  sendChatPrompt(val);
});
document.getElementById("userInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    document.getElementById("sendBtn").click();
  }
});
document.querySelectorAll(".chat-chip").forEach((c) => {
  c.addEventListener("click", () => sendChatPrompt(c.dataset.q));
});

// 8. Best Now Modal (Fixed: always opens visibly from anywhere on page)
document.getElementById("insightsBtn")?.addEventListener("click", async () => {
  const modal = document.getElementById("insightsModal");
  const grid = document.getElementById("insightsModalGrid");
  modal.style.display = "flex";
  grid.innerHTML = `<p style="color:var(--muted);">Checking live timings &amp; footfall across Kanpur...</p>`;

  try {
    const res = await fetch("/api/ai-insights");
    const data = await res.json();
    const list = data.top_visit_now || [];
    grid.innerHTML = list.length
      ? list.map((x) => `
        <div class="insight-card" style="cursor:pointer;" onclick="document.getElementById('insightsModal').style.display='none'; showDetails('${x.name.replace(/'/g, "\\'")}')">
          <h4>${x.name}</h4>
          <div class="insight-score">${x.visit_score}% Visit Score • ${x.crowd_level} Crowd</div>
          <p>${x.advice}</p>
        </div>
      `).join("")
      : `<p style="color:var(--muted);">No recommendations available right now.</p>`;
  } catch (err) {
    grid.innerHTML = `<p style="color:#f87171;">Could not load live insights. Please check that the Flask server is running.</p>`;
  }
});
document.getElementById("closeInsightsModal")?.addEventListener("click", () => {
  document.getElementById("insightsModal").style.display = "none";
});
window.addEventListener("click", (e) => {
  const im = document.getElementById("insightsModal");
  if (e.target === im) im.style.display = "none";
});
document.getElementById("closeInsightsBtn")?.addEventListener("click", () => {
  document.getElementById("insightsBanner").classList.add("hidden");
});

// 9. Trip Planner Drawer
window.addToTrip = function (placeId, name) {
  if (!tripStops.some((s) => s.place_id === placeId)) {
    tripStops.push({ place_id: placeId, name });
    showToast(`Added "${name}" to Trip Planner`);
  } else {
    showToast(`"${name}" is already in your Trip Planner`);
  }
  renderTripStops();
  loadLiveWeather();
  document.getElementById("plannerDrawer").classList.remove("hidden");
};
window.moveTripStop = function (idx, dir) {
  const target = idx + dir;
  if (target < 0 || target >= tripStops.length) return;
  const temp = tripStops[idx];
  tripStops[idx] = tripStops[target];
  tripStops[target] = temp;
  renderTripStops();
};

let plannerUserCoords = null;
function updatePlannerOriginUI() {
  const el = document.getElementById("plannerOriginText");
  if (!el) return;
  if (plannerUserCoords && plannerUserCoords.isGps) {
    el.textContent = `📍 Start: Your Exact GPS (${plannerUserCoords.lat.toFixed(4)}, ${plannerUserCoords.lng.toFixed(4)})`;
  } else {
    el.textContent = "📍 Start: Kanpur Central (tap 'Use My GPS' for exact location)";
  }
}

window.detectPlannerGps = function () {
  if (!navigator.geolocation) {
    showToast("GPS not supported in this browser.");
    return;
  }
  const el = document.getElementById("plannerOriginText");
  if (el) el.textContent = "📍 Detecting your exact GPS location...";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      plannerUserCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude, isGps: true };
      updatePlannerOriginUI();
      renderTripStops();
      showToast("Exact GPS location updated!");
    },
    () => {
      plannerUserCoords = { lat: 26.4499, lng: 80.3319, isGps: false };
      updatePlannerOriginUI();
      showToast("GPS blocked — using Kanpur Central as starting point.");
    },
    { enableHighAccuracy: true, timeout: 6000 }
  );
};

function ensurePlannerGps() {
  updatePlannerOriginUI();
  if (plannerUserCoords || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      plannerUserCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude, isGps: true };
      updatePlannerOriginUI();
      renderTripStops();
    },
    () => {
      plannerUserCoords = { lat: 26.4499, lng: 80.3319, isGps: false };
      updatePlannerOriginUI();
    },
    { timeout: 5000 }
  );
}

function calcDistKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function renderTripStops() {
  ensurePlannerGps();
  const cnt = document.getElementById("plannerCount");
  if (cnt) cnt.textContent = tripStops.length;
  updateRouteEstimator();
  const list = document.getElementById("plannerList");
  if (!list) return;

  const refCoords = plannerUserCoords || { lat: 26.4499, lng: 80.3319, isGps: false };
  const refLabel = refCoords.isGps ? "from your location" : "from Kanpur Central";

  list.innerHTML = tripStops.length
    ? tripStops.map((s, idx) => {
        const full = allApiPlaces.find((p) => p.place_id === s.place_id) || s;
        const distFromUser = (full.latitude && full.longitude)
          ? calcDistKm(refCoords.lat, refCoords.lng, full.latitude, full.longitude).toFixed(1)
          : null;
        const prevFull = idx > 0 ? (allApiPlaces.find((p) => p.place_id === tripStops[idx - 1].place_id) || tripStops[idx - 1]) : null;
        let legLabel = distFromUser ? `${distFromUser} km ${refLabel}` : "Kanpur";
        if (idx > 0 && prevFull && prevFull.latitude && prevFull.longitude && full.latitude && full.longitude) {
          const legKm = calcDistKm(prevFull.latitude, prevFull.longitude, full.latitude, full.longitude).toFixed(1);
          legLabel = `From ${prevFull.name.split("(")[0].trim()} → ${legKm} km` + (distFromUser ? ` (${distFromUser} km ${refLabel})` : "");
        }
        const dist = legLabel;
        const storyObj = typeof getPlaceStoryAndHistory === "function" ? getPlaceStoryAndHistory(full) : null;
        const storyText = (storyObj && storyObj.history) ? storyObj.history : (full.description || "");
        return `
      <li class="planner-stop-card">
        <div class="planner-stop-top">
          <span class="stop-num-badge">${idx + 1}</span>
          <div style="flex:1; min-width:0;">
            <div style="font-weight:700; font-size:13.5px;">${escapeHtml(full.name)}</div>
            <div style="font-size:11.5px; color:var(--accent); font-weight:600;">📍 ${escapeHtml(dist)}</div>
          </div>
          <span style="display:flex;align-items:center;gap:4px;">
            <button type="button" onclick="moveTripStop(${idx},-1)" title="Move up" style="border:1px solid var(--line);background:var(--surface);border-radius:6px;padding:1px 6px;font-size:11px;cursor:pointer;">↑</button>
            <button type="button" onclick="moveTripStop(${idx},1)" title="Move down" style="border:1px solid var(--line);background:var(--surface);border-radius:6px;padding:1px 6px;font-size:11px;cursor:pointer;">↓</button>
            <button type="button" onclick="tripStops.splice(${idx},1);renderTripStops();" title="Remove" style="border:0;background:none;font-size:16px;cursor:pointer;">×</button>
          </span>
        </div>
        <div class="planner-stop-meta">
          <span>🕒 <strong>Timings:</strong> ${escapeHtml(full.timings || "Open Daily")}</span>
          <span>🎟️ <strong>Entry Fee:</strong> ${escapeHtml(full.entry_fee || "Free")}</span>
        </div>
        ${full.description ? `<p class="planner-stop-desc"><strong>✨ Place Vibe:</strong> ${escapeHtml(full.description)}</p>` : ""}
        ${storyText && storyText !== full.description ? `<p class="planner-stop-story"><strong>📖 Story:</strong> ${escapeHtml(storyText)}</p>` : ""}
      </li>`;
      }).join("")
    : `<li style="color:var(--muted);">Select 1 or more places above to view distance from you, entry fee &amp; story!</li>`;
}
window.copyItinerary = function (text) {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).then(() => showToast("Trip copied to clipboard!"));
  } else {
    showToast("Copy ready: " + text);
  }
};

function autoBuild1DayPlan() {
  if (!allApiPlaces.length) {
    showToast("Loading landmarks, please wait a moment...");
    return;
  }
  const preferredNames = ["JK Temple", "Nana Rao Park", "Moti Jheel", "Ganga Barrage (Lav Kush)", "Bithoor (Valmiki Ashram)"];
  const openPlaces = allApiPlaces.filter((p) => p.crowd_prediction?.crowd_level !== "Closed");
  const picked = [];
  preferredNames.forEach((name) => {
    const match = openPlaces.find((p) => p.name.toLowerCase().includes(name.toLowerCase().split(" ")[0]));
    if (match && !picked.some((x) => x.place_id === match.place_id) && picked.length < 4) {
      picked.push({ place_id: match.place_id, name: match.name });
    }
  });
  if (picked.length < 4) {
    openPlaces
      .slice()
      .sort((a, b) => (b.crowd_prediction?.visit_score || 0) - (a.crowd_prediction?.visit_score || 0))
      .forEach((p) => {
        if (picked.length < 4 && !picked.some((x) => x.place_id === p.place_id)) {
          picked.push({ place_id: p.place_id, name: p.name });
        }
      });
  }
  tripStops = picked;
  const titleInp = document.getElementById("itineraryTitle");
  if (titleInp && !titleInp.value.trim()) {
    titleInp.value = "Smart 1-Day Kanpur Circuit";
  }
  renderTripStops();
  showToast("✨ Built a balanced 1-Day Kanpur Plan!");
}

document.getElementById("autoPlanBtn")?.addEventListener("click", autoBuild1DayPlan);

async function loadSavedItineraries() {
  const res = await fetch("/api/itineraries");
  const data = await res.json();
  window._savedItinerariesCache = data.itineraries || [];
  document.getElementById("savedItineraries").innerHTML = window._savedItinerariesCache.length
    ? window._savedItinerariesCache.map((it, idx) => {
        const routeText = (it.stops || []).map((s) => s.name).join(" → ");
        const safeCopy = `${it.title}: ${routeText}`.replace(/'/g, "\'");
        return `
          <div class="saved-it-card">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
              <strong style="flex:1;">${it.title}</strong>
              <button type="button" class="theme-toggle" style="font-size:10px; padding:3px 8px;" onclick="loadSavedTrip(${idx})">Load</button>
              <button type="button" class="theme-toggle" style="font-size:10px; padding:3px 8px;" onclick="copyItinerary('${safeCopy}')">Copy</button>
            </div>
            <small style="color:var(--muted);">${it.created_at}</small><br/>
            <span>${routeText}</span>
          </div>
        `;
      }).join("")
    : `<p style="font-size:12px; color:var(--muted); margin:0;">No saved trips yet. Build one above and click Save!</p>`;
}
document.getElementById("plannerBtn")?.addEventListener("click", () => {
  document.getElementById("plannerDrawer").classList.toggle("hidden");
});
document.getElementById("closePlannerBtn")?.addEventListener("click", () => {
  document.getElementById("plannerDrawer").classList.add("hidden");
});
document.getElementById("openRouteBtn")?.addEventListener("click", () => {
  if (!tripStops.length) {
    showToast("Please add at least one stop or click ✨ Auto-Build 1-Day Plan first.");
    return;
  }
  const waypoints = tripStops.map((s) => {
    const p = allApiPlaces.find((x) => x.place_id === s.place_id);
    return p && p.latitude && p.longitude ? `${p.latitude},${p.longitude}` : encodeURIComponent(`${s.name}, Kanpur`);
  });
  const url = `https://www.google.com/maps/dir/${waypoints.join("/")}`;
  window.open(url, "_blank", "noopener");
});

document.getElementById("optimizeTripBtn")?.addEventListener("click", () => {
  if (tripStops.length < 2) {
    showToast("Please add at least 2 stops, or click ✨ Auto-Build 1-Day Plan.");
    return;
  }
  const names = tripStops.map((s) => s.name).join(", ");
  document.getElementById("plannerDrawer")?.classList.add("hidden");
  const chatWin = document.getElementById("chatWindow");
  if (chatWin) chatWin.classList.remove("hidden");
  const prompt = `Please arrange these Kanpur stops in the best time-saving order with ideal timings and food breaks: ${names}`;
  if (typeof sendChatPrompt === "function") {
    sendChatPrompt(prompt);
  } else {
    const inp = document.getElementById("chatInput");
    if (inp) {
      inp.value = prompt;
      document.getElementById("sendBtn")?.click();
    }
  }
});

document.getElementById("plannerForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!tripStops.length) {
    showToast("Please add at least one stop or click ✨ Auto-Build 1-Day Plan first.");
    return;
  }
  const title = document.getElementById("itineraryTitle").value.trim();
  const res = await fetch("/api/itineraries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, place_ids: tripStops.map((s) => s.place_id) }),
  });
  if (res.ok) {
    document.getElementById("itineraryTitle").value = "";
    tripStops = [];
    renderTripStops();
    loadSavedItineraries();
    showToast("Custom circuit saved!");
  }
});

document.addEventListener("DOMContentLoaded", () => {
  initFavoriteButtons();
  initCardQuickControls();
  initScrollReveal();
  animateHeroStats();
  initPhotoLightbox();
  initHeroCarousel();
  initKanpurTimeline();
  updateCityPulse();
  setInterval(updateCityPulse, 60000);
  initBackendData();
  renderTripStops();
});


// Corridor Card Filter + One-Click Circuit Load
let activeCorridorName = "";
window.filterByCorridor = function (corridorName) {
  activeCorridorName = corridorName;
  const cards = document.querySelectorAll("#placesGrid .destination-card");
  let visible = 0;
  cards.forEach((card) => {
    const match = (card.dataset.corridor || "").toLowerCase() === corridorName.toLowerCase();
    card.classList.toggle("hidden", !match);
    if (match) visible++;
  });
  document.getElementById("filterStatus").textContent = `${corridorName}: ${visible} landmarks`;
  const banner = document.getElementById("corridorBanner");
  if (banner) {
    banner.classList.remove("hidden");
    document.getElementById("corridorBannerTitle").textContent = corridorName;
    document.getElementById("corridorBannerMeta").textContent = `${visible} curated stops in this circuit · Ready to load into your Trip Planner`;
  }
  syncMapWithVisibleCards();
  document.getElementById("places")?.scrollIntoView({ behavior: "smooth" });
  showToast(`Filtered: ${corridorName}`);
};

document.getElementById("resetCorridorBtn")?.addEventListener("click", () => {
  activeCorridorName = "";
  document.getElementById("corridorBanner")?.classList.add("hidden");
  filterCards(document.getElementById("searchInput")?.value || "");
});

document.getElementById("loadCorridorTripBtn")?.addEventListener("click", () => {
  if (!activeCorridorName) return;
  const matches = allApiPlaces.filter(
    (p) => (p.corridor || "").toLowerCase() === activeCorridorName.toLowerCase()
  );
  if (!matches.length) {
    showToast("Loading corridor stops...");
    return;
  }
  matches.forEach((p) => {
    if (!tripStops.some((s) => s.place_id === p.place_id)) {
      tripStops.push({ place_id: p.place_id, name: p.name });
    }
  });
  const titleInp = document.getElementById("itineraryTitle");
  if (titleInp && !titleInp.value.trim()) titleInp.value = activeCorridorName;
  renderTripStops();
  document.getElementById("plannerDrawer")?.classList.remove("hidden");
  showToast(`Loaded ${matches.length} stops from ${activeCorridorName}!`);
});


// 10. Industry Polish: Scroll Progress, Back-to-Top, Active Nav, Quick Card Controls, Compare & Print Trip
window.addEventListener("scroll", () => {
  const bar = document.getElementById("scrollProgress");
  if (bar) {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.width = max > 0 ? `${Math.min(100, (window.scrollY / max) * 100)}%` : "0%";
  }
  const topBtn = document.getElementById("backToTopBtn");
  if (topBtn) topBtn.classList.toggle("show", window.scrollY > 450);

  const sections = ["corridors", "places", "architecture", "hotels", "food", "smart-recommendations"];
  let current = "";
  sections.forEach((id) => {
    const el = document.getElementById(id);
    if (el && window.scrollY >= el.offsetTop - 150) current = id;
  });
  document.querySelectorAll(".nav-links a").forEach((a) => {
    a.classList.toggle("nav-active", a.getAttribute("href") === `#${current}`);
  });
});

document.getElementById("backToTopBtn")?.addEventListener("click", () => {
  window.scrollTo({ top: 0, behavior: "smooth" });
});

document.getElementById("openNowChip")?.addEventListener("click", (e) => {
  onlyOpenNow = !onlyOpenNow;
  e.currentTarget.classList.toggle("active", onlyOpenNow);
  filterCards(document.getElementById("searchInput").value);
});

document.getElementById("freeEntryChip")?.addEventListener("click", (e) => {
  onlyFreeEntry = !onlyFreeEntry;
  e.currentTarget.classList.toggle("active", onlyFreeEntry);
  filterCards(document.getElementById("searchInput").value);
});

function updateCompareBar() {
  const bar = document.getElementById("compareBar");
  const txt = document.getElementById("compareBarText");
  if (!bar || !txt) return;
  if (!compareList.length) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  txt.textContent = compareList.length === 1
    ? `Comparing: ${compareList[0]} (pick 1 more)`
    : `Ready: ${compareList[0]} vs ${compareList[1]}`;
}

window.toggleCompare = function (name, btn) {
  if (compareList.includes(name)) {
    compareList = compareList.filter((x) => x !== name);
    btn?.classList.remove("active");
  } else {
    if (compareList.length >= 2) {
      const removed = compareList.shift();
      document.querySelectorAll(".compare-card-btn").forEach((b) => {
        if (b.dataset.place === removed) b.classList.remove("active");
      });
    }
    compareList.push(name);
    btn?.classList.add("active");
  }
  updateCompareBar();
};

document.getElementById("clearCompareBtn")?.addEventListener("click", () => {
  compareList = [];
  document.querySelectorAll(".compare-card-btn").forEach((b) => b.classList.remove("active"));
  updateCompareBar();
});

document.getElementById("openCompareBtn")?.addEventListener("click", () => {
  if (compareList.length < 2) {
    showToast("Please select 2 landmarks to compare!");
    return;
  }
  const p1 = findApiPlace(compareList[0]);
  const p2 = findApiPlace(compareList[1]);
  if (!p1 || !p2) return;
  const wrap = document.getElementById("compareTableWrap");
  wrap.innerHTML = `
    <table class="compare-table">
      <tr><th>Feature</th><td><strong>${p1.name}</strong></td><td><strong>${p2.name}</strong></td></tr>
      <tr><th>Locality</th><td>${p1.locality}</td><td>${p2.locality}</td></tr>
      <tr><th>Corridor</th><td>${p1.corridor}</td><td>${p2.corridor}</td></tr>
      <tr><th>Timings</th><td>${p1.timings}</td><td>${p2.timings}</td></tr>
      <tr><th>Entry Fee</th><td>${p1.entry_fee}</td><td>${p2.entry_fee}</td></tr>
      <tr><th>Closed On</th><td>${p1.closed_on}</td><td>${p2.closed_on}</td></tr>
      <tr><th>Best Time</th><td>${p1.best_time}</td><td>${p2.best_time}</td></tr>
      <tr><th>Crowd Now</th><td>${p1.crowd_prediction?.crowd_level || "Moderate"} (${p1.crowd_prediction?.visit_score || 75}%)</td><td>${p2.crowd_prediction?.crowd_level || "Moderate"} (${p2.crowd_prediction?.visit_score || 75}%)</td></tr>
    </table>
  `;
  document.getElementById("compareModal").style.display = "flex";
});

document.getElementById("closeCompareModal")?.addEventListener("click", () => {
  document.getElementById("compareModal").style.display = "none";
});
window.addEventListener("click", (e) => {
  const cm = document.getElementById("compareModal");
  if (e.target === cm) cm.style.display = "none";
});

function initCardQuickControls() {
  document.querySelectorAll("#placesGrid .destination-card").forEach((card) => {
    const content = card.querySelector(".card-content");
    const actions = card.querySelector(".card-actions");
    if (!content || !actions || card.querySelector(".card-quick-row")) return;
    const name = card.dataset.name;
    const row = document.createElement("div");
    row.className = "card-quick-row";
    row.innerHTML = `
      <span class="corridor-mini">${card.dataset.corridor || "Kanpur"}</span>
      <div class="card-mini-btns">
        <button type="button" class="mini-icon-btn compare-card-btn" data-place="${name}">⚖ Compare</button>
        <button type="button" class="mini-icon-btn quick-trip-btn">+ Trip</button>
      </div>
    `;
    row.querySelector(".compare-card-btn").addEventListener("click", (e) => {
      toggleCompare(name, e.currentTarget);
    });
    row.querySelector(".quick-trip-btn").addEventListener("click", () => {
      const m = findApiPlace(name);
      if (m) addToTrip(m.place_id, m.name);
      else showToast("Loading place data...");
    });
    content.insertBefore(row, actions);
  });
}

// Food cards -> Ask Kanpur Mitra directly
document.querySelectorAll(".food-card").forEach((fc) => {
  fc.addEventListener("click", () => {
    const dish = fc.querySelector("h3")?.textContent;
    if (!dish) return;
    document.getElementById("chatWindow")?.classList.add("open");
    sendChatPrompt(`${dish} Kanpur me kahan sabse best milta hai?`);
  });
});

// Subtle Scroll Reveal
function initScrollReveal() {
  const targets = document.querySelectorAll(".corridor-card, .culture-panel, .place-card");
  if (!("IntersectionObserver" in window)) return;
  const obs = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) {
        en.target.classList.add("revealed");
        obs.unobserve(en.target);
      }
    });
  }, { threshold: 0.08 });
  targets.forEach((t) => {
    t.classList.add("reveal-ready");
    obs.observe(t);
  });
}


window.applyMoodFilter = function (cat) {
  const pill = document.querySelector(`#categoryPills .filter-pill[data-cat="${cat}"]`);
  if (pill) pill.click();
  document.getElementById("places")?.scrollIntoView({ behavior: "smooth" });
};

document.getElementById("shareGuideBtn")?.addEventListener("click", async () => {
  const shareData = {
    title: "Kanpur Tourism Assistant",
    text: "Check out this smart Kanpur travel guide with live timings, 21 landmarks & Kanpur Mitra!",
    url: window.location.href,
  };
  if (navigator.share) {
    try { await navigator.share(shareData); return; } catch (e) {}
  }
  if (navigator.clipboard) {
    navigator.clipboard.writeText(window.location.href).then(() => showToast("Guide link copied to clipboard!"));
  }
});

// Voice Input for Kanpur Mitra
document.getElementById("voiceChatBtn")?.addEventListener("click", () => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast("Voice input works best in Chrome or Edge!");
    return;
  }
  const btn = document.getElementById("voiceChatBtn");
  const rec = new SpeechRec();
  rec.lang = "en-IN";
  rec.interimResults = false;
  btn.classList.add("listening");
  showToast("Listening... speak now!");
  rec.onresult = (ev) => {
    const transcript = ev.results[0][0].transcript;
    const inp = document.getElementById("userInput");
    if (inp) {
      inp.value = transcript;
      document.getElementById("sendBtn")?.click();
    }
  };
  rec.onerror = () => showToast("Could not hear clearly — try typing!");
  rec.onend = () => btn.classList.remove("listening");
  rec.start();
});


window.askMitraQuick = function (q) {
  document.getElementById("chatWindow")?.classList.add("open");
  sendChatPrompt(q);
};

// Keyboard Escape closes open modals, drawer, or chat
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  window.speechSynthesis?.cancel(); document.getElementById("placeModal").style.display = "none";
  document.getElementById("insightsModal").style.display = "none";
  document.getElementById("compareModal").style.display = "none";
  document.getElementById("plannerDrawer")?.classList.add("hidden");
  document.getElementById("chatWindow")?.classList.remove("open");
});


// 12. Animated Hero Counters & Photo Lightbox
function animateHeroStats() {
  const nums = document.querySelectorAll(".h-stat strong");
  nums.forEach((el) => {
    const raw = el.textContent.trim();
    const match = raw.match(/^(\d+)(.*)$/);
    if (!match || raw.includes("/")) return;
    const target = parseInt(match[1], 10);
    const suffix = match[2] || "";
    let cur = 0;
    const step = Math.max(1, Math.ceil(target / 18));
    const timer = setInterval(() => {
      cur = Math.min(target, cur + step);
      el.textContent = (target < 10 && cur < 10 ? "0" : "") + cur + suffix;
      if (cur >= target) clearInterval(timer);
    }, 32);
  });
}

function initPhotoLightbox() {
  const lb = document.getElementById("photoLightbox");
  const lbImg = document.getElementById("lightboxImg");
  const lbCap = document.getElementById("lightboxCaption");
  if (!lb || !lbImg || !lbCap) return;

  document.querySelectorAll(".card-image, .hero-showcase img").forEach((img) => {
    img.style.cursor = "zoom-in";
    img.addEventListener("click", (e) => {
      if (img.classList.contains("image-unavailable")) return;
      e.stopPropagation();
      lbImg.src = img.src;
      lbCap.textContent = img.alt || "Kanpur Landmark";
      lb.classList.add("open");
    });
  });

  document.getElementById("closeLightbox")?.addEventListener("click", () => lb.classList.remove("open"));
  lb.addEventListener("click", (e) => {
    if (e.target === lb) lb.classList.remove("open");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") lb.classList.remove("open");
  });
}


// 13. FIXED Audio Story Walk & Souvenir Postcard Studio + Hero Carousel & 24-Hour Timeline
function pickNaturalEnglishVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  if (!voices.length) return null;
  const preferred = [
    "Natural", "Aria", "Jenny", "Neerja", "Sonia", "Libby",
    "Google UK English Female", "Google US English", "Samantha", "Karen"
  ];
  for (const key of preferred) {
    const match = voices.find((v) => v.lang.startsWith("en") && v.name.includes(key));
    if (match) return match;
  }
  return voices.find((v) => v.lang === "en-IN" || v.lang.startsWith("en")) || voices[0];
}

if ("speechSynthesis" in window) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}

window.toggleAudioStory = function (name, locality, storyText) {
  if (!("speechSynthesis" in window)) {
    showToast("Audio Story works best in Chrome, Edge, or Safari!");
    return;
  }
  const btn = document.getElementById("listenStoryBtn");
  if (window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
    if (btn) btn.textContent = "🎧 Listen to Story";
    return;
  }
  window.speechSynthesis.cancel();
  const cleanStory = (storyText || "").replace(/\s+/g, " ").trim();
  const utt = new SpeechSynthesisUtterance(
    `Here is a quick story about ${name}, located in ${locality}. ${cleanStory}`
  );
  const voice = pickNaturalEnglishVoice();
  if (voice) utt.voice = voice;
  utt.lang = voice?.lang || "en-IN";
  utt.rate = 0.98;
  utt.pitch = 1.0;
  utt.onend = () => {
    if (btn) btn.textContent = "🎧 Listen to Story";
  };
  utt.onerror = () => {
    if (btn) btn.textContent = "🎧 Listen to Story";
  };
  if (btn) btn.textContent = "⏹ Stop Audio";
  window.speechSynthesis.speak(utt);
  showToast(`🎧 Narrating ${name}${voice ? ` (${voice.name.split(" ")[0]})` : ""}`);
};

window.generateKanpurPostcard = function (placeName, locality) {
  const card = Array.from(document.querySelectorAll("#placesGrid .destination-card")).find((c) => {
    const cname = (PLACE_ALIASES[c.dataset.name] || c.dataset.name).toLowerCase();
    return cname === placeName.toLowerCase() || placeName.toLowerCase().includes(c.dataset.name.toLowerCase());
  });
  const imgEl = card?.querySelector("img");
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 1120;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#fdfaf6";
  ctx.fillRect(0, 0, 900, 1120);
  ctx.strokeStyle = "#c48f45";
  ctx.lineWidth = 8;
  ctx.strokeRect(24, 24, 852, 1072);

  ctx.fillStyle = "#a64b52";
  ctx.font = "bold 20px Georgia, serif";
  ctx.fillText("KANPUR TOURISM SOUVENIR POSTCARD", 60, 78);
  ctx.fillStyle = "#c48f45";
  ctx.font = "600 15px Arial, sans-serif";
  ctx.fillText(new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }).toUpperCase(), 60, 106);

  ctx.fillStyle = "#2a181c";
  ctx.fillRect(60, 134, 780, 680);
  if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
    try {
      ctx.drawImage(imgEl, 60, 134, 780, 680);
    } catch (e) {}
  } else {
    ctx.fillStyle = "#f4d39c";
    ctx.font = "italic 28px Georgia, serif";
    ctx.fillText(placeName, 95, 480);
  }

  ctx.fillStyle = "#221a1d";
  ctx.font = "bold 44px Georgia, serif";
  ctx.fillText(placeName, 60, 895, 780);
  ctx.fillStyle = "#6e6064";
  ctx.font = "500 22px Arial, sans-serif";
  ctx.fillText(`${locality} · Kanpur, Uttar Pradesh`, 60, 938);
  ctx.fillStyle = "#a64b52";
  ctx.font = "italic 22px Georgia, serif";
  ctx.fillText("“Streets full of stories, memories by the Ganga.”", 60, 1005);
  ctx.fillStyle = "#c48f45";
  ctx.font = "bold 14px Arial, sans-serif";
  ctx.fillText("✦ GENERATED WITH KANPUR MITRA", 60, 1055);

  const link = document.createElement("a");
  link.download = `Kanpur_Postcard_${placeName.replace(/[^a-z0-9]+/gi, "_")}.png`;
  link.href = canvas.toDataURL("image/png");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast(`🖼️ Downloaded Souvenir Postcard for ${placeName}!`);
};

function initHeroCarousel() {
  const dots = Array.from(document.querySelectorAll(".hc-dot"));
  const img = document.getElementById("heroCarouselImg");
  const titleEl = document.querySelector(".hero-showcase-overlay h3");
  const subEl = document.querySelector(".hero-showcase-overlay p");
  if (!dots.length || !img) return;
  let idx = 0;
  const setSlide = (i) => {
    idx = i % dots.length;
    dots.forEach((d, k) => d.classList.toggle("active", k === idx));
    const d = dots[idx];
    img.style.opacity = "0.35";
    setTimeout(() => {
      img.src = d.dataset.src;
      if (titleEl) titleEl.innerHTML = d.dataset.title;
      if (subEl) subEl.innerHTML = d.dataset.sub;
      img.style.opacity = "1";
    }, 180);
  };
  dots.forEach((d, i) => d.addEventListener("click", () => setSlide(i)));
  setInterval(() => setSlide(idx + 1), 4200);
}

const TIMELINE_DATA = {
  morning: {
    title: "Sunrise Boat Rides & Peaceful Darshan",
    desc: "Start around 6:30 AM at Brahmavart Ghat (Bithoor) or Atal Ghat for calm Ganga reflections, followed by quiet morning prayers at ISKCON or Anandeshwar Temple.",
    cat: "spiritual",
    btn: "Explore Spiritual Spots ↗"
  },
  midday: {
    title: "Walk Through 1857 Heritage",
    desc: "Explore the shaded avenues of Nana Rao Park, the red-brick Gothic arches of Kanpur Memorial Church, and historic artifacts at Kanpur Sangrahalaya.",
    cat: "historical",
    btn: "Explore Heritage Landmarks ↗"
  },
  afternoon: {
    title: "Lush Eco-Parks & Planetarium Shows",
    desc: "Spend a relaxed afternoon amid Allen Forest Zoo's greenery (closed Mondays) or catch an astronomy show at Kanpur Planetarium.",
    cat: "museums",
    btn: "Explore Parks & Museums ↗"
  },
  evening: {
    title: "Golden Hour at Ganga Barrage & JK Temple",
    desc: "Feel the cool river breeze at Ganga Barrage around sunset, watch Moti Jheel's musical fountain, and admire JK Temple's illuminated marble facade.",
    cat: "parks",
    btn: "Explore Evening Spots ↗"
  },
  night: {
    title: "Iconic Kanpur Chaat & Sweet Trails",
    desc: "Wrap up your evening with Swaroop Nagar's famous Gadbad Chaat, Paani Batashe, Badnaam Kulfi, and a gift box of Thaggu Ke Laddu.",
    scrollFood: true,
    btn: "See Local Cuisine ↗"
  }
};

function initKanpurTimeline() {
  const tabs = document.querySelectorAll(".tl-tab");
  const card = document.getElementById("timelineCard");
  if (!tabs.length || !card) return;
  const renderSlot = (slot) => {
    const info = TIMELINE_DATA[slot];
    if (!info) return;
    card.innerHTML = `
      <div>
        <h3>${info.title}</h3>
        <p>${info.desc}</p>
      </div>
      <button type="button" class="read-more-btn" id="tlActionBtn">${info.btn}</button>
    `;
    document.getElementById("tlActionBtn")?.addEventListener("click", () => {
      if (info.scrollFood) {
        document.getElementById("food")?.scrollIntoView({ behavior: "smooth" });
      } else {
        applyMoodFilter(info.cat);
      }
    });
  };
  tabs.forEach((t) => {
    t.addEventListener("click", () => {
      tabs.forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      renderSlot(t.dataset.slot);
    });
  });
  renderSlot("morning");
}

// 14. Live Kanpur Weather & Haversine Route Distance/Transit Estimator
async function loadLiveWeather() {
  const el = document.getElementById("liveWeatherBadge");
  if (!el) return;
  try {
    const res = await fetch("/api/weather");
    const w = await res.json();
    el.innerHTML = `⛅ <strong>${w.temp_c}°C</strong> · ${w.condition} (Wind ${w.wind_kmh} km/h)`;
    el.title = w.advisory || "";
  } catch (e) {
    el.textContent = "⛅ Kanpur Weather Ready";
  }
}

function haversineKmClient(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseEntryFeeInr(feeText) {
  if (!feeText) return 0;
  const t = String(feeText).toLowerCase();
  if (t.includes("free")) return 0;
  const m = t.match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

function getTripMetrics() {
  const coords = tripStops
    .map((s) => allApiPlaces.find((p) => p.place_id === s.place_id))
    .filter(Boolean);
  let totalKm = 0;
  for (let i = 1; i < coords.length; i++) {
    totalKm += haversineKmClient(
      coords[i - 1].latitude,
      coords[i - 1].longitude,
      coords[i].latitude,
      coords[i].longitude
    );
  }
  const mode = document.getElementById("transportModeSelect")?.value || "cab";
  let transportCost = 0;
  let modeLabel = "Cab";
  if (mode === "auto") {
    transportCost = coords.length >= 2 ? Math.round(30 + totalKm * 12) : 0;
    modeLabel = "Auto/E-Rickshaw";
  } else if (mode === "car") {
    transportCost = coords.length >= 2 ? Math.round(totalKm * 9) : 0;
    modeLabel = "Private Car Fuel";
  } else {
    transportCost = coords.length >= 2 ? Math.round(60 + totalKm * 18) : 0;
    modeLabel = "Cab";
  }
  const entryFees = coords.reduce((sum, p) => sum + parseEntryFeeInr(p.entry_fee), 0);
  return {
    kmRounded: totalKm.toFixed(1),
    estMins: coords.length >= 2 ? Math.max(15, Math.round(totalKm * 3.2)) : 0,
    transportCost,
    modeLabel,
    entryFees,
    totalCost: transportCost + entryFees,
    hasRoute: coords.length >= 2,
  };
}

function updateRouteEstimator() {
  const box = document.getElementById("routeEstimatorBox");
  if (!box) return;
  if (tripStops.length < 1) {
    box.classList.add("hidden");
    return;
  }

  const refCoords = plannerUserCoords || { lat: 26.4499, lng: 80.3319, isGps: false };
  const startName = refCoords.isGps ? "Your Location" : "Kanpur Central";
  let prevLat = refCoords.lat;
  let prevLng = refCoords.lng;
  let prevName = startName;
  let totalKm = 0;

  const legRows = tripStops.map((s, idx) => {
    const full = allApiPlaces.find((p) => p.place_id === s.place_id) || s;
    const stopName = (full.name || "").split("(")[0].trim();
    let legKm = 0;
    if (full.latitude && full.longitude) {
      legKm = calcDistKm(prevLat, prevLng, full.latitude, full.longitude);
      totalKm += legKm;
      prevLat = full.latitude;
      prevLng = full.longitude;
    }
    const mins = Math.max(5, Math.round(legKm * 3.2));
    const rowHtml = `<div class="route-leg-row"><strong>${idx + 1}.</strong> ${escapeHtml(prevName)} → <strong>${escapeHtml(stopName)}</strong> <span>${legKm.toFixed(1)} km (~${mins} min)</span></div>`;
    prevName = stopName;
    return rowHtml;
  });

  const totalMins = Math.max(10, Math.round(totalKm * 3.2));
  const m = getTripMetrics();
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="route-legs-title">🗺️ Step-by-Step Route (Kahan se Kahan)</div>
    ${legRows.join("")}
    <div class="route-legs-total">
      <span>Total Distance: <strong>${totalKm.toFixed(1)} km</strong> (~${totalMins} min drive)</span>
      <span>Total Entry Fees: <strong>₹${m.entryFees}</strong></span>
    </div>
  `;
}

document.getElementById("transportModeSelect")?.addEventListener("change", updateRouteEstimator);

function exportTripCardPng() {
  if (!tripStops.length) {
    showToast("Please add at least one stop or click ✨ Auto-Build 1-Day Plan first.");
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = Math.max(640, 380 + tripStops.length * 72);
  const ctx = canvas.getContext("2d");

  // Background gradient (Sunlit Champagne Ivory)
  const bg = ctx.createLinearGradient(0, 0, 900, canvas.height);
  bg.addColorStop(0, "#fdfaf6");
  bg.addColorStop(1, "#f6ebe0");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Top Accent Header Bar
  const hdr = ctx.createLinearGradient(0, 0, 900, 0);
  hdr.addColorStop(0, "#d44d42");
  hdr.addColorStop(1, "#d48938");
  ctx.fillStyle = hdr;
  ctx.fillRect(0, 0, 900, 14);

  // Title & Subtitle
  const customTitle = document.getElementById("itineraryTitle")?.value.trim() || "My Kanpur Heritage Circuit";
  ctx.fillStyle = "#d44d42";
  ctx.font = "bold 16px sans-serif";
  ctx.fillText("KANPUR TOURISM ASSISTANT · OFFICIAL ITINERARY", 56, 68);

  ctx.fillStyle = "#221a1d";
  ctx.font = "bold 36px Georgia, serif";
  ctx.fillText(customTitle.slice(0, 38), 56, 114);

  const m = getTripMetrics();
  ctx.fillStyle = "#6c5b5f";
  ctx.font = "18px sans-serif";
  const summaryLine = m.hasRoute
    ? `${tripStops.length} Stops  •  ${m.kmRounded} km  •  ~${m.estMins} min  •  Est. ₹${m.totalCost} (${m.modeLabel})`
    : `${tripStops.length} Stop  •  Entry Fees ₹${m.entryFees}`;
  ctx.fillText(summaryLine, 56, 150);

  // Divider
  ctx.strokeStyle = "rgba(212, 137, 56, 0.45)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(56, 174);
  ctx.lineTo(844, 174);
  ctx.stroke();

  // Stops
  tripStops.forEach((s, i) => {
    const y = 224 + i * 72;
    const place = allApiPlaces.find((p) => p.place_id === s.place_id);
    ctx.fillStyle = "#d44d42";
    ctx.beginPath();
    ctx.arc(74, y - 6, 18, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(String(i + 1), 74, y);
    ctx.textAlign = "left";

    ctx.fillStyle = "#221a1d";
    ctx.font = "bold 22px Georgia, serif";
    ctx.fillText(s.name, 110, y - 4);

    ctx.fillStyle = "#6c5b5f";
    ctx.font = "15px sans-serif";
    const meta = place ? `${place.locality} · ${place.timings} · ${place.entry_fee}` : "Kanpur Landmark";
    ctx.fillText(meta.slice(0, 75), 110, y + 20);
  });

  // Footer
  ctx.fillStyle = "#6c5b5f";
  ctx.font = "15px sans-serif";
  ctx.fillText("Generated by Kanpur Mitra • kanpurtourismassistant@gmail.com", 56, canvas.height - 36);

  const link = document.createElement("a");
  link.download = "Kanpur_Trip_Itinerary.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
  showToast("📄 Trip Card PNG downloaded!");
}

document.getElementById("exportTripCardBtn")?.addEventListener("click", exportTripCardPng);


/* === CRAZY POP, 3D TILT & CURSOR SPOTLIGHT SUITE === */
function initCrazyPopAndTiltEffects() {
  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canHover = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  if (canHover && !prefersReduced && !document.getElementById("heroCursorAura")) {
    const aura = document.createElement("div");
    aura.id = "heroCursorAura";
    aura.className = "hero-cursor-aura";
    document.body.appendChild(aura);
    let auraVisible = false;
    document.addEventListener("mousemove", (e) => {
      if (!auraVisible) { aura.style.opacity = "1"; auraVisible = true; }
      aura.style.left = `${e.clientX}px`;
      aura.style.top = `${e.clientY}px`;
    }, { passive: true });
    document.addEventListener("mouseleave", () => { aura.style.opacity = "0"; auraVisible = false; });
  }

  const hero = document.querySelector(".hero, .hero-section");
  const mosaic = document.querySelector(".hero-mosaic, .hero-bento, .hero-media");
  if (hero && mosaic && canHover && !prefersReduced) {
    hero.addEventListener("mousemove", (e) => {
      const rect = hero.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      mosaic.style.transform = `perspective(1100px) rotateY(${nx * 6}deg) rotateX(${-ny * 5}deg)`;
    }, { passive: true });
    hero.addEventListener("mouseleave", () => { mosaic.style.transform = ""; });
  }

  const popSelector = [
    ".destination-card", ".place-card", ".corridor-card", ".hotel-card",
    ".food-card", ".bento-card", ".insight-card", ".rec-card"
  ].join(", ");
  const tiltSelector = [
    ".destination-card", ".place-card", ".corridor-card", ".hotel-card", ".food-card", ".bento-card"
  ].join(", ");

  const popObserver = !prefersReduced && "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-popped");
            popObserver.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08, rootMargin: "0px 0px -30px 0px" })
    : null;

  function attachTilt(el) {
    if (!canHover || prefersReduced || el.dataset.tiltBound === "1") return;
    el.dataset.tiltBound = "1";
    el.classList.add("tilt-card");
    el.addEventListener("mousemove", (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const px = x / rect.width;
      const py = y / rect.height;
      const rotY = (px - 0.5) * 9;
      const rotX = (0.5 - py) * 9;
      el.style.setProperty("--spot-x", `${x}px`);
      el.style.setProperty("--spot-y", `${y}px`);
      el.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateY(-4px) scale3d(1.015, 1.015, 1.015)`;
    });
    el.addEventListener("mouseleave", () => { el.style.transform = ""; });
  }

  function enhanceDynamicCards(root = document) {
    const popEls = root.querySelectorAll ? root.querySelectorAll(popSelector) : [];
    popEls.forEach((el, idx) => {
      if (el.dataset.popBound === "1") return;
      el.dataset.popBound = "1";
      if (!prefersReduced && popObserver) {
        el.classList.add("pop-reveal");
        el.style.setProperty("--pop-delay", `${(idx % 6) * 65}ms`);
        popObserver.observe(el);
      }
    });
    const tiltEls = root.querySelectorAll ? root.querySelectorAll(tiltSelector) : [];
    tiltEls.forEach(attachTilt);
  }

  enhanceDynamicCards(document);
  new MutationObserver((mutations) => {
    mutations.forEach((m) => {
      if (m.addedNodes?.length) enhanceDynamicCards(document);
    });
  }).observe(document.body, { childList: true, subtree: true });

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button, .btn, .filter-btn, .mood-chip, .quick-chip, .corridor-chip");
    if (!btn || prefersReduced) return;
    const rect = btn.getBoundingClientRect();
    const ripple = document.createElement("span");
    ripple.className = "click-ripple";
    ripple.style.left = `${e.clientX - rect.left}px`;
    ripple.style.top = `${e.clientY - rect.top}px`;
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 600);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initCrazyPopAndTiltEffects);
} else {
  initCrazyPopAndTiltEffects();
}

function populateQuickAddPlaces() {
  const sel = document.getElementById("quickAddPlaceSelect");
  if (!sel || !allApiPlaces.length) return;
  const current = sel.value;
  sel.innerHTML = `<option value="">Choose a Kanpur place...</option>` +
    allApiPlaces.map((p) => `<option value="${p.place_id}">${p.name} (${p.locality})</option>`).join("");
  if (current) sel.value = current;
}

window.loadSavedTrip = function (idx) {
  const it = (window._savedItinerariesCache || [])[idx];
  if (!it || !it.stops) return;
  tripStops = it.stops.map((s) => ({ place_id: s.place_id, name: s.name }));
  const titleInp = document.getElementById("itineraryTitle");
  if (titleInp) titleInp.value = it.title || "";
  renderTripStops();
  showToast(`Loaded "${it.title}" into planner!`);
};

document.getElementById("quickAddPlaceBtn")?.addEventListener("click", () => {
  const sel = document.getElementById("quickAddPlaceSelect");
  const pid = parseInt(sel?.value || "", 10);
  if (!pid) {
    showToast("Please select a landmark from the dropdown first.");
    return;
  }
  const p = allApiPlaces.find((x) => x.place_id === pid);
  if (p) {
    window.addToTrip(p.place_id, p.name);
    sel.value = "";
  }
});

document.getElementById("clearTripBtn")?.addEventListener("click", () => {
  if (!tripStops.length) {
    showToast("Your trip list is already empty.");
    return;
  }
  tripStops = [];
  renderTripStops();
  showToast("Cleared all stops.");
});

document.getElementById("plannerBtn")?.addEventListener("click", populateQuickAddPlaces);

window.addPlaceByIdToTrip = function (placeId) {
  const p = allApiPlaces.find((x) => x.place_id === placeId);
  if (!p) return;
  if (!tripStops.some((s) => s.place_id === p.place_id)) {
    tripStops.push({ place_id: p.place_id, name: p.name });
    renderTripStops();
    showToast(`Added ${p.name} to your Trip!`);
  } else {
    showToast(`${p.name} is already in your Trip`);
  }
};

window.applyPresetTrip = function (presetKey) {
  const presets = {
    spiritual: [1, 4, 2, 10], // JK Temple, ISKCON, Bithoor, Atal Ghat
    heritage: [13, 14, 16, 17], // Nana Rao Park, Memorial Church, Phool Bagh, Museum
    family: [7, 8, 9, 11], // Zoo, Moti Jheel, Ganga Barrage, Blue World
  };
  const titles = {
    spiritual: "Kanpur Spiritual Tour",
    heritage: "1857 Heritage Walk",
    family: "Kanpur Family & Parks Day",
  };
  const ids = presets[presetKey] || [];
  const chosen = ids.map((id) => allApiPlaces.find((p) => p.place_id === id)).filter(Boolean);
  if (!chosen.length) {
    showToast("Places are still loading — try again in a second.");
    return;
  }
  tripStops.length = 0;
  chosen.forEach((p) => tripStops.push({ place_id: p.place_id, name: p.name }));
  const titleInput = document.getElementById("itineraryTitle");
  if (titleInput) titleInput.value = titles[presetKey] || "My Kanpur Trip";
  renderTripStops();
  showToast(`Loaded "${titles[presetKey]}" (${chosen.length} stops)!`);
};

document.getElementById("quickAddPlaceSelect")?.addEventListener("change", (e) => {
  const pid = parseInt(e.target.value || "", 10);
  if (!pid) return;
  addPlaceByIdToTrip(pid);
  e.target.value = "";
});

window.copyCurrentTrip = function () {
  if (!tripStops.length) {
    showToast("Add at least 1 place first!");
    return;
  }
  const text = tripStops.map((s, i) => `${i + 1}. ${s.name}`).join("\n");
  if (navigator.clipboard) {
    navigator.clipboard.writeText("My Kanpur Trip:\n" + text).then(() => showToast("Trip plan copied!"));
  } else {
    showToast("Trip ready to share!");
  }
};

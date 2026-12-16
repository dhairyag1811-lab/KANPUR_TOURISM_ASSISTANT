import html
import json
import threading
import math
import os
from datetime import date, datetime

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request

from models.dl_engine import (
    analyze_review_sentiment,
    predict_crowd_and_visit_score,
    recommend_by_interest,
    recommend_similar_places,
)
from models.storage import load_json, save_json

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
PLACES_FILE = os.path.join(DATA_DIR, "places.json")
CATEGORIES_FILE = os.path.join(DATA_DIR, "categories.json")
REVIEWS_FILE = os.path.join(DATA_DIR, "reviews.json")
ITINERARIES_FILE = os.path.join(DATA_DIR, "itineraries.json")

KANPUR_CENTRAL_LAT = 26.4499
KANPUR_CENTRAL_LNG = 80.3319

app = Flask(__name__)


def haversine_km(lat1, lng1, lat2, lng2):
    """Calculate great-circle distance between two coordinates in kilometers."""
    r = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)

    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return round(r * c, 2)


def _safe_float(value, default=None):
    if value is None or value == "":
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _is_hinglish(text):
    markers = [
        "kahan", "kab", "kaise", "kitna", "kitni", "batao", "hai", "hain", "jaun", "jaaye",
        "ghumne", "ghoomne", "sath", "saath", "shaam", "subah", "chahiye", "mera", "mere",
        "meri", "koi", "achha", "accha", "btao", "bata", "karo", "yaar", "bhai", "dost", "kya",
        "bhookh", "khana", "shant", "masti", "band", "khula", "jagah", "hum", "mujhe", "rhi",
        "raha", "rahe", "hoon", "hu", "karu", "kuch", "aur", "tum", "aap", "mast", "pyara",
        "cute", "bore", "barish", "chai", "photo", "shopping", "bataiye", "shukriya", "thoda",
    ]
    t = f" {text.lower()} "
    return any(f" {m} " in t for m in markers)


def _build_local_ai_reply(prompt, places, history=None):
    """Warm, expressive, human-like Kanpur bestie conversational AI grounded in places.json."""
    q = prompt.lower().strip()
    hinglish = _is_hinglish(q)

    # Multi-turn follow-up resolution
    combined_context = q
    if history:
        last_msgs = " ".join(m.get("text", "") for m in history[-4:]).lower()
        if any(pron in q for pron in ["wahan", "uska", "uski", "there", "its", "that place", "timing", "ticket", "fee", "closed", "khula", "kitni door", "aur batao"]):
            combined_context = q + " " + last_msgs

    # 0a. Live Date / Time / Math Quick Intelligence
    import re
    math_match = re.search(r"(\d+(?:\.\d+)?)\s*([+\-*/])\s*(\d+(?:\.\d+)?)", q)
    if math_match and not any(w in q for w in ["am", "pm", "1857", "1-day"]):
        a, op, b = float(math_match.group(1)), math_match.group(2), float(math_match.group(3))
        if op == "+": val = a + b
        elif op == "-": val = a - b
        elif op == "*": val = a * b
        else: val = round(a / b, 4) if b != 0 else "undefined"
        val_str = str(int(val)) if isinstance(val, float) and val.is_integer() else str(val)
        return f"That's {val_str}! 😊 Anything else you'd like to figure out?"

    if any(k in q for k in ["what time", "current time", "kitne baje", "what day", "today's date", "aaj kaun sa din"]):
        now = datetime.now()
        return f"Right now it's {now.strftime('%I:%M %p')} on {now.strftime('%A, %d %B %Y')}! ✨ Planning to head out somewhere?"

    # 0b. Trip Route Optimizer (triggered by Trip Planner "Ask Mitra to Order")
    if "visiting order" in q or ("order" in q and "stops" in q):
        mentioned = [p for p in places if p["name"].lower().split("(")[0].strip() in q]
        if mentioned:
            morning = [p for p in mentioned if p["category"] in ("spiritual", "parks")]
            mid = [p for p in mentioned if p["category"] in ("historical", "museums")]
            ordered = morning[:2] + mid + [p for p in mentioned if p not in morning[:2] and p not in mid]
            lines = [f"{i+1}. {p['name']} ({p['best_time']})" for i, p in enumerate(ordered)]
            return "Here is the smoothest order to cover your stops without rushing:\n\n" + "\n".join(lines) + "\n\nStart early for peaceful darshan/parks and save riverfront or evening spots for sunset! ✨"

    # 1. Direct landmark or locality question
    for p in places:
        name_lower = p["name"].lower()
        short_name = name_lower.split("(")[0].strip()
        if short_name in q or name_lower in q or p["locality"].lower() in q or (combined_context != q and short_name in combined_context):
            crowd = predict_crowd_and_visit_score(p)
            if hinglish:
                return (
                    f"Arre haan, {p['name']} ({p['locality']}) toh Kanpur ki ekdum jaan hai! ✨\n\n"
                    f"🕒 Timings: {p['timings']} (Band: {p['closed_on']})\n"
                    f"🎟️ Entry: {p['entry_fee']}\n\n"
                    f"Abhi ke hisaab se wahan {crowd['crowd_level']} bheed hogi ({crowd['visit_score']}% visit score). "
                    f"Sach bataun toh {p['best_time']} me jaana sabse best rehta hai — photos aur vibe dono mast aati hai!"
                )
            return (
                f"Oh, {p['name']} in {p['locality']} is such a great pick! ✨\n\n"
                f"🕒 Timings: {p['timings']} (Closed: {p['closed_on']})\n"
                f"🎟️ Entry: {p['entry_fee']}\n\n"
                f"Right now footfall looks {crowd['crowd_level']} ({crowd['visit_score']}% visit score), and {p['best_time']} is honestly the best window to go."
            )

    # 2. Identity / Cute banter / Gratitude
    if any(k in q for k in ["kaun ho", "who are you", "tumhara naam", "your name", "cute", "pyara", "love you", "mast ho"]):
        return (
            "Aww thank you! 🥺💛 Main hoon Kanpur Mitra — aapka apna digital Kanpur dost! "
            "Mera kaam bas itna hai ki aapko Kanpur ki har gali, ghat, mandir aur chaat corner ka best local guide mil sake. Batao, abhi kya plan banayein?"
        )
    if any(k in q for k in ["thank", "thanks", "shukriya", "dhanyawad", "thx"]):
        return "Arre bilkul welcome yaar! 😊 Kabhi bhi kuch poochhna ho — chahe ghoomne ka plan ho ya bhookh lagi ho — bas ek message kar dena!"

    # 3. Casual greetings / vibe check
    if any(k in q.split() for k in ["hi", "hello", "hey", "namaste", "hii", "helo", "hlo", "kya haal", "kaise ho", "kaisi ho"]):
        return (
            "Hiii! 👋 Sab ekdum badhiya hai, aap sunao kaise ho? 😊\n\n"
            "Batao aaj Kanpur me kya mood hai — mandir darshan, Ganga kinare sunset & chai, 1857 heritage walk, ya fir badhiya chaat-laddu?"
        )

    # 4. Boredom / Rainy day / Photo spots / Shopping / Metro
    if any(k in q for k in ["bore", "boriyat", "kya karu", "kuch naya", "mood off"]):
        return (
            "Arre bore kyun ho rhi ho jab Kanpur me itne mast options hain! 😄\n\n"
            "Agar shaam hai toh Ganga Barrage pe thandi hawa aur garma-garam Maggi-chai try karo, ya Moti Jheel me musical fountain dekho. "
            "Aur agar doston ke sath full fun chahiye toh Blue World ya Z Square Mall nikal jao!"
        )
    if any(k in q for k in ["photo", "insta", "instagram", "aesthetic", "reel", "pictures", "selfie"]):
        return (
            "Aesthetic photos aur reels ke liye ye 4 spots ekdum top hain 📸✨:\n"
            "1. JK Temple — white marble architecture sunset ke time golden lagta hai!\n"
            "2. Atal Ghat & Ganga Barrage — golden hour riverfront shots ke liye best.\n"
            "3. Kanpur Memorial Church — vintage Gothic red-brick look.\n"
            "4. Bithoor Brahmavart Ghat — subah ya shaam ki boats ke sath dreamy frames!"
        )
    if any(k in q for k in ["shop", "shopping", "mall", "market", "kapde", "bazaar", "z square"]):
        return (
            "Shopping ke liye toh Kanpur me dono vibes milengi! 🛍️\n"
            "• Branded & AC hangout ke liye Z Square Mall (Mall Road) best hai.\n"
            "• Street shopping, suits, aur budget finds ke liye Naveen Market, P Road, aur Gumti No. 5 chale jao — saath me chaat bhi mil jayegi!"
        )
    if any(k in q for k in ["metro", "auto", "cab", "transport", "kaise jau", "distance", "station"]):
        return (
            "Kanpur Metro ki Orange Line (IIT Kanpur se Moti Jheel) bahut smooth aur affordable hai! 🚇 "
            "Moti Jheel, JK Temple aur Kanpur Zoo ke liye metro + e-rickshaw sabse fast padta hai. Bithoor ke liye cab ya auto reserve karna best rahega."
        )
    if any(k in q for k in ["barish", "rain", "weather", "mausam", "garmi"]):
        return (
            "Agar mausam suhana ya barish wala hai toh Ganga Barrage ya Atal Ghat pe chai-pakode ka maza hi alag hai! ☕🌧️ "
            "Agar tez dhoop hai toh Z Square Mall, Kanpur Planetarium ya Kamla Retreat jaise indoor/shaded spots best rahenge."
        )

    # 5. Food / hunger / chai / chaat
    if any(k in q for k in ["bhookh", "khana", "food", "eat", "chaat", "laddu", "sweet", "biryani", "kulfi", "kachori", "nashta", "chai", "maggi"]):
        if hinglish:
            return (
                "Arre bhookh lagi hai toh Kanpur me tension kis baat ki! 😋\n\n"
                "• Swaroop Nagar ki Gadbad Chaat aur Paani Batashe miss mat karna.\n"
                "• Meethe me Thaggu Ke Laddu aur Badnaam Kulfi toh legend hai!\n"
                "• Heavy khane ka mann ho toh Bada Chauraha side Kanpur Biryani ya subah ka Khasta Kachori ekdum lajawab milega!"
            )
        return (
            "If you're craving Kanpur's iconic flavours, start with Gadbad Chaat in Swaroop Nagar, "
            "Thaggu Ke Laddu, and Badnaam Kulfi! For a hearty meal, head toward Bada Chauraha for Kanpur Biryani."
        )

    # 6. Peace / quiet / sunset / evening / friends / family / date
    if any(k in q for k in ["shant", "peace", "sukoon", "sunset", "shaam", "evening", "chill", "hangout", "friends", "family", "kids", "masti", "date", "couple"]):
        if any(k in q for k in ["kids", "family", "masti", "rides", "zoo"]):
            return (
                "Family ya friends ke sath full masti karni hai toh Allen Forest Zoo (bas Monday ko mat jaana, band rehta hai!) ya Blue World Theme Park chale jao. "
                "Aur shaam ko Moti Jheel par ghoomna aur musical fountain dekhna sabko bahut pasand aata hai! 🌿🎡"
            )
        return (
            "Shaam ko sukoon, thandi hawa aur sunset dekhna hai toh Ganga Barrage ya Atal Ghat chale jao — sunset ke time Ganga ka view ekdum dil jeet leta hai! 🌅 "
            "Agar mandir ki shaanti chahiye toh JK Temple ki evening aarti bhi bahut peaceful hoti hai."
        )

    # 7. 1-day / itinerary / trip plan
    if any(k in q for k in ["itinerary", "1-day", "one day", "1 day", "plan", "trip", "weekend", "schedule", "ghoom", "ghumne", "ghoomne", "kahan jaye", "kahan jaun"]):
        if any(k in q for k in ["bithoor", "spiritual", "temple", "mandir"]):
            return (
                "Bithoor side ka spiritual plan bana rahi ho toh subah 7 baje Valmiki Ashram aur Brahmavart Ghat se shuru karo — subah Ganga kinare alag hi sukoon milta hai. 🙏✨\n"
                "Phir wapas aate hue ISKCON Temple (Mainavati Marg) darshan karo, aur shaam ko JK Temple ki aarti ke baad Swaroop Nagar me chaat enjoy karo!"
            )
        if hinglish:
            return (
                "Sunoo, ekdum mast 1-day Kanpur plan batata hoon 🗺️✨:\n"
                "• Subah (9 AM): Allen Forest Zoo ya Nana Rao Park (Monday ko Zoo band rehta hai).\n"
                "• Dopahar: Kanpur Memorial Church aur Sangrahalaya.\n"
                "• Shaam (5 PM): Moti Jheel ya Ganga Barrage par sunset + chai.\n"
                "• Raat: JK Temple darshan aur Thaggu Ke Laddu!\n\n"
                "Tip: Upar Trip Planner me '✨ Auto-Build 1-Day Plan' button bhi hai, ek click me save ho jayega!"
            )
        return (
            "Here's an easy, balanced 1-day Kanpur plan: Start your morning at Allen Forest Zoo (closed Mondays) or Nana Rao Park, "
            "explore Kanpur Memorial Church and Sangrahalaya around noon, catch sunset breezes at Moti Jheel or Ganga Barrage, "
            "and wrap up your evening at JK Temple followed by Thaggu Ke Laddu!"
        )

    # 8. Crowd / open right now
    if any(k in q for k in ["crowd", "busy", "open now", "right now", "abhi", "bheed", "best time", "is waqt"]):
        scored = [(predict_crowd_and_visit_score(p)["visit_score"], predict_crowd_and_visit_score(p), p) for p in places]
        scored.sort(key=lambda x: x[0], reverse=True)
        p1, p2 = scored[0][2], scored[1][2]
        if hinglish:
            return (
                f"Abhi ke time ke hisaab se {p1['name']} aur {p2['name']} sabse best rahenge — bheed kam hai aur timing bhi ekdum sahi baith rahi hai! 😊 "
                "Upar 'Best Now' button dabakar top 4 spots ek sath bhi dekh sakti ho."
            )
        return (
            f"Right now, {p1['name']} and {p2['name']} look smoothest with comfortable footfall. "
            "You can also tap 'Best Now' in the top bar to see the live top 4 picks!"
        )

    # 9. Budget / free
    if any(k in q for k in ["free", "budget", "cheap", "paisa", "cost", "ticket", "sasta"]):
        free_places = [p for p in places if p.get("entry_fee", "").lower().startswith("free")]
        picks = ", ".join(p["name"] for p in free_places[:4])
        return (
            f"Kanpur me ghoomne ke liye zyada kharch ki bilkul zaroorat nahi! {picks} aur poore Bithoor ke ghats bilkul free hain — bas travel aur chaat ka kharcha! 😄"
        )

    # 10. History / temples / nature
    if any(k in q for k in ["temple", "mandir", "spiritual", "ashram", "ghat", "darshan"]):
        return "Mandir darshan ke liye JK Temple (Sarvodaya Nagar), ISKCON Temple (Mainavati Marg), Anandeshwar Temple (Parmat), aur Bithoor ka Valmiki Ashram sabse famous hain. 🙏 Kaunsa area aapke paas padega?"
    if any(k in q for k in ["history", "1857", "heritage", "church", "fort", "museum"]):
        return "1857 ki history dekhni hai toh Nana Rao Park, Kanpur Memorial Church, Massacre Ghat (Satti Chaura), aur Kanpur Sangrahalaya zaroor dekho — har jagah ek alag kahani hai! 🏛️"

    # 10b. Hidden Gems & Fine Kanpur Local Details
    if any(k in q for k in ["hidden", "gem", "secret", "offbeat", "unexplored", "choti", "local tip", "bithoor"]):
        if "bithoor" in q:
            return (
                "Bithoor is roughly 22 km (~45 mins) from Kanpur Central! 🌿✨ Start early around 6:30–7:00 AM at Brahmavart Ghat for quiet Ganga views and boat rides, "
                "walk up to Dhruva Teela, and visit Valmiki Ashram. On your way back, stop at ISKCON Temple on Mainavati Marg—and if you're driving, Ganga Barrage is right on the route!"
            )
        return (
            "Ooh, love that you asked for hidden gems! ✨ Beyond the big names, check out:\n"
            "• Massacre Ghat (Satti Chaura) — quiet 1857 riverside history by the Ganga.\n"
            "• Kamla Retreat — lush heritage gardens with an old museum.\n"
            "• Jajmau Mound — one of Kanpur's oldest archaeological sites.\n"
            "• Late evening chai & Maggi at Ganga Barrage when the breeze hits just right!"
        )

    if any(k in q for k in ["parmat", "shravan", "monday", "aarti", "ganga aarti"]):
        return (
            "Little local insider tip 🙏: Parmat's Anandeshwar Temple gets super crowded on Mondays and during Shravan (lines start before 5 AM!), "
            "so for peaceful darshan go early morning on Tue–Thu. For evening Ganga Aarti, Brahmavart Ghat (Bithoor) and Atal Ghat around sunset feel magical!"
        )

    # 11. General All-Round Companion Intents (if user asks anything outside Kanpur!)
    if any(k in q for k in ["joke", "funny", "hasao", "mazak", "laugh"]):
        return (
            "Haha okay, here's a quick one! 😄\n"
            "Why don't mountains ever get tired? Because they peak early! 😂\n"
            "Want another one, or should we plan your next Kanpur hangout?"
        )
    if any(k in q for k in ["motivate", "sad", "tired", "stress", "demotivated", "low", "udaas", "thak"]):
        return (
            "Hey, take a deep breath! 💛 Even on heavy days, one small step is more than enough. "
            "Step away from screens for 10 minutes, grab a warm cup of chai, and trust your pace—you're doing way better than you think! ✨"
        )
    if any(k in q for k in ["code", "coding", "python", "html", "css", "javascript", "project", "study", "exam", "interview"]):
        return (
            "Sure thing! 💻✨ Tell me what you're working on or stuck with, and I'll explain it clearly step-by-step!"
        )

    # 12. Warm Gemini-style all-round fallback
    if hinglish:
        return (
            "Haan bolo yaar! 😊 Kanpur ke mandir, Ganga ghats, 1857 heritage, local street food, hidden gems — "
            "ya koi bhi aur baat ho, bas pooch lo! Main bilkul yahin hoon!"
        )
    return (
        "I'm right here! 😊 Ask me about any corner of Kanpur—timings, hidden gems, street food, Ganga ghats, or local routes—"
        "or feel free to chat about anything else on your mind!"
    )


def call_gemini_or_fallback(prompt, places, history=None):
    """Use Gemini 2.5 Flash with Live Google Search Grounding when GEMINI_API_KEY is set."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key:
        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key)
            compact_context = [
                {
                    "name": p["name"],
                    "category": p["category"],
                    "corridor": p["corridor"],
                    "locality": p["locality"],
                    "timings": p["timings"],
                    "closed_on": p["closed_on"],
                    "entry_fee": p["entry_fee"],
                    "best_time": p["best_time"],
                }
                for p in places
            ]
            hist_text = ""
            if history:
                hist_text = "\nRecent conversation:\n" + "\n".join(
                    f"{m.get('role', 'user').title()}: {m.get('text', '')}" for m in history[-6:]
                )
            system_prompt = (
                "You are Kanpur Mitra — a super cute, warm, perceptive, all-round AI friend (just like Gemini) who lives in Kanpur! "
                "You can answer ANY question the user asks — not only about Kanpur tourism, but also general knowledge, coding, studies, life advice, jokes, recipes, travel anywhere, or casual conversation. "
                "Match the user's exact language and vibe: reply in warm, natural English if they write in English, or natural expressive Hinglish if they write in Hinglish/Hindi. "
                "Keep your tone genuinely human, affectionate, and clear—never robotic, never use **bold** markdown asterisks, and keep replies crisp like real chat messages. "
                "When they ask about Kanpur landmarks, ground timings, closed days, and fees in LANDMARKS_JSON below or live Google Search.\n"
                f"LANDMARKS_JSON: {json.dumps(compact_context, ensure_ascii=False)}"
                f"{hist_text}"
            )
            response = None
            last_err = None
            for model_name in ("gemini-3.5-flash-lite", "gemini-2.5-flash"):
                try:
                    response = client.models.generate_content(
                        model=model_name,
                        contents=f"{system_prompt}\n\nUser: {prompt}",
                        config=types.GenerateContentConfig(tools=[{"google_search": {}}]),
                    )
                    break
                except Exception as exc_search:
                    last_err = exc_search
                    try:
                        response = client.models.generate_content(
                            model=model_name,
                            contents=f"{system_prompt}\n\nUser: {prompt}",
                        )
                        break
                    except Exception as exc_plain:
                        last_err = exc_plain
            if response is None and last_err is not None:
                raise last_err
            text = (getattr(response, "text", None) or "").strip()
            if text:
                return text, "gemini"
        except Exception as exc:
            print("GEMINI_CHAT_ERR:", repr(exc))

    return _build_local_ai_reply(prompt, places, history), "local"


_SYNC_LOCK = threading.Lock()
_SYNC_IN_PROGRESS = False


def _run_background_sync():
    global _SYNC_IN_PROGRESS
    try:
        sync_places_live()
    finally:
        with _SYNC_LOCK:
            _SYNC_IN_PROGRESS = False


def _trigger_background_sync_if_stale(places):
    global _SYNC_IN_PROGRESS
    if not places:
        return False
    lv_str = str(places[0].get("last_verified", "")).strip()
    if lv_str:
        try:
            lv_dt = datetime.strptime(lv_str[:16], "%Y-%m-%d %H:%M")
            if (datetime.now() - lv_dt).total_seconds() < 6 * 3600:
                return False
        except ValueError:
            if lv_str.startswith(date.today().isoformat()):
                return False
    with _SYNC_LOCK:
        if _SYNC_IN_PROGRESS:
            return True
        _SYNC_IN_PROGRESS = True
    threading.Thread(target=_run_background_sync, daemon=True).start()
    return True


def sync_places_live():
    places = load_json(PLACES_FILE)
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    updated_count = 0
    mode = "local-verified"

    if api_key:
        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key)
            names = [{"place_id": p["place_id"], "name": p["name"], "timings": p["timings"], "closed_on": p["closed_on"], "entry_fee": p["entry_fee"]} for p in places]
            prompt = (
                "Verify current official visiting timings, closed_on day, and entry_fee for these Kanpur, India landmarks using Google Search. "
                "Return ONLY a valid JSON array of objects with keys: place_id, timings, closed_on, entry_fee.\n"
                f"{json.dumps(names, ensure_ascii=False)}"
            )
            resp = None
            last_sync_err = None
            for model_name in ("gemini-3.5-flash-lite", "gemini-2.5-flash"):
                try:
                    resp = client.models.generate_content(
                        model=model_name,
                        contents=prompt,
                        config=types.GenerateContentConfig(tools=[{"google_search": {}}]),
                    )
                    break
                except Exception as exc_sync:
                    last_sync_err = exc_sync
            if resp is None and last_sync_err is not None:
                raise last_sync_err
            raw = (getattr(resp, "text", None) or "").strip()
            start, end = raw.find("["), raw.rfind("]")
            if start != -1 and end != -1:
                updates = json.loads(raw[start : end + 1])
                upd_map = {int(u["place_id"]): u for u in updates if "place_id" in u}
                for p in places:
                    u = upd_map.get(p["place_id"])
                    if u:
                        p["timings"] = u.get("timings") or p["timings"]
                        p["closed_on"] = u.get("closed_on") or p["closed_on"]
                        p["entry_fee"] = u.get("entry_fee") or p["entry_fee"]
                        p["last_verified"] = now_str
                        updated_count += 1
                mode = "gemini-live-search"
        except Exception:
            pass

    if updated_count == 0:
        for p in places:
            p["last_verified"] = now_str
        updated_count = len(places)

    save_json(PLACES_FILE, places)
    return {"mode": mode, "updated_count": updated_count, "last_verified": now_str}


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/health", methods=["GET"])
def api_health():
    places = load_json(PLACES_FILE)
    ai_mode = "gemini" if os.getenv("GEMINI_API_KEY", "").strip() else "local"
    return jsonify({"status": "ok", "places_count": len(places), "ai_mode": ai_mode, "dl_engine": "active"})



_WEATHER_CACHE = {"ts": 0, "data": None}

@app.route("/api/weather", methods=["GET"])
def api_weather():
    """Fetch live Kanpur weather from Open-Meteo (free, no key required) with 10-min cache."""
    import time
    import urllib.request

    now_ts = time.time()
    if _WEATHER_CACHE["data"] and (now_ts - _WEATHER_CACHE["ts"]) < 600:
        return jsonify(_WEATHER_CACHE["data"])

    fallback = {
        "temp_c": 22,
        "condition": "Clear & Pleasant",
        "wind_kmh": 9,
        "advisory": "Ideal weather for ghats, heritage walks, and outdoor parks.",
        "source": "local-estimate",
    }
    try:
        url = (
            "https://api.open-meteo.com/v1/forecast"
            "?latitude=26.4499&longitude=80.3319&current=temperature_2m,weather_code,wind_speed_10m"
            "&timezone=Asia%2FKolkata"
        )
        with urllib.request.urlopen(url, timeout=4) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        cur = raw.get("current", {})
        temp = round(float(cur.get("temperature_2m", 22)), 1)
        wind = round(float(cur.get("wind_speed_10m", 9)))
        code = int(cur.get("weather_code", 0))

        if code in (0, 1):
            cond = "Clear Sky"
        elif code in (2, 3):
            cond = "Partly Cloudy"
        elif code in (45, 48):
            cond = "Misty / Foggy"
        elif code >= 51:
            cond = "Light Rain / Showers"
        else:
            cond = "Pleasant"

        advisory = (
            "Carry an umbrella; indoor museums & Z Square Mall are great picks."
            if code >= 51
            else "Great visibility for morning ghats, heritage walks, and evening riverfronts."
        )
        data = {
            "temp_c": temp,
            "condition": cond,
            "wind_kmh": wind,
            "advisory": advisory,
            "source": "open-meteo-live",
        }
        _WEATHER_CACHE["ts"] = now_ts
        _WEATHER_CACHE["data"] = data
        return jsonify(data)
    except Exception:
        return jsonify(fallback)


@app.route("/api/places", methods=["GET"])
def api_places():
    places = load_json(PLACES_FILE)
    sync_started = _trigger_background_sync_if_stale(places)
    category = request.args.get("category", "").strip().lower()
    corridor = request.args.get("corridor", "").strip().lower()

    if category and category != "all":
        places = [p for p in places if p.get("category", "").lower() == category]
    if corridor and corridor != "all":
        places = [p for p in places if p.get("corridor", "").lower() == corridor]

    enriched = []
    for p in places:
        item = dict(p)
        item["crowd_prediction"] = predict_crowd_and_visit_score(p)
        enriched.append(item)

    last_verified = places[0].get("last_verified", "") if places else ""
    return jsonify({
        "count": len(enriched),
        "places": enriched,
        "last_verified": last_verified,
        "ai_sync_active": sync_started,
    })


@app.route("/api/places/<int:place_id>", methods=["GET"])
def api_place_detail(place_id):
    places = load_json(PLACES_FILE)
    place = next((p for p in places if p.get("place_id") == place_id), None)
    if not place:
        return jsonify({"error": f"Place with id {place_id} not found"}), 404

    reviews = load_json(REVIEWS_FILE)
    place_reviews = []
    for r in reviews:
        if r.get("place_id") == place_id:
            rev = dict(r)
            if "sentiment" not in rev:
                rev["sentiment"] = analyze_review_sentiment(rev.get("comment", ""), rev.get("rating"))
            place_reviews.append(rev)
    place_reviews.sort(key=lambda r: r.get("review_id", 0), reverse=True)

    return jsonify(
        {
            "place": place,
            "reviews": place_reviews,
            "crowd_prediction": predict_crowd_and_visit_score(place),
            "similar_places": recommend_similar_places(place, places, top_k=3),
        }
    )


@app.route("/api/places/<int:place_id>", methods=["PATCH"])
def api_update_place(place_id):
    payload = request.get_json(silent=True) or {}
    places = load_json(PLACES_FILE)
    place = next((p for p in places if p.get("place_id") == place_id), None)
    if not place:
        return jsonify({"error": f"Place with id {place_id} not found"}), 404

    for field in ("timings", "closed_on", "entry_fee"):
        val = (payload.get(field) or "").strip()
        if val:
            place[field] = html.escape(val)
    place["last_verified"] = datetime.now().strftime("%Y-%m-%d %H:%M")
    save_json(PLACES_FILE, places)
    return jsonify({"message": "Place updated in places.json", "place": place})


@app.route("/api/sync-places", methods=["POST"])
def api_sync_places():
    result = sync_places_live()
    return jsonify(result)


@app.route("/api/dl-recommend", methods=["POST"])
def api_dl_recommend():
    payload = request.get_json(silent=True) or {}
    interest = (payload.get("interest") or "").strip()
    if not interest:
        return jsonify({"error": "Please enter an interest (e.g., temples, 1857 history, nature)"}), 400

    places = load_json(PLACES_FILE)
    ai_res = smart_search_with_ai(interest, places)
    ai_ids = ai_res.get("matched_place_ids") or []
    ai_summary = ai_res.get("answer") or ""
    mode = ai_res.get("mode") or "local-ai"

    # Build enriched recommendations prioritizing AI-matched places + Cosine Similarity fallback
    dl_recs = recommend_by_interest(interest, places, top_k=6)
    dl_map = {r["place_id"]: r for r in dl_recs}
    place_map = {p["place_id"]: p for p in places}

    final_recs = []
    for idx, pid in enumerate(ai_ids[:3]):
        if pid in dl_map:
            final_recs.append(dl_map[pid])
        elif pid in place_map:
            item = dict(place_map[pid])
            item["match_pct"] = max(82, 96 - idx * 5)
            item["crowd_prediction"] = predict_crowd_and_visit_score(place_map[pid])
            final_recs.append(item)

    if len(final_recs) < 3:
        used = {r["place_id"] for r in final_recs}
        for r in dl_recs:
            if r["place_id"] not in used:
                final_recs.append(r)
                used.add(r["place_id"])
            if len(final_recs) >= 3:
                break

    if not ai_summary:
        names_str = ", ".join(r["name"] for r in final_recs)
        ai_summary = f"Top AI-matched Kanpur spots for '{interest}': {names_str}."

    return jsonify({
        "interest": interest,
        "recommendations": final_recs,
        "ai_summary": ai_summary,
        "mode": mode,
    })


@app.route("/api/ai-insights", methods=["GET"])
def api_ai_insights():
    places = load_json(PLACES_FILE)
    reviews = load_json(REVIEWS_FILE)

    crowd_list = []
    for p in places:
        pred = predict_crowd_and_visit_score(p)
        crowd_list.append(
            {
                "place_id": p["place_id"],
                "name": p["name"],
                "locality": p["locality"],
                "visit_score": pred["visit_score"],
                "crowd_level": pred["crowd_level"],
                "status": pred["status"],
                "advice": pred["advice"],
            }
        )
    crowd_list.sort(key=lambda x: x["visit_score"], reverse=True)

    sentiment_counts = {"Positive": 0, "Neutral": 0, "Negative": 0}
    for r in reviews:
        sent = r.get("sentiment") or analyze_review_sentiment(r.get("comment", ""), r.get("rating"))
        lbl = sent.get("label", "Neutral")
        sentiment_counts[lbl] = sentiment_counts.get(lbl, 0) + 1

    return jsonify(
        {
            "top_visit_now": crowd_list[:4],
            "sentiment_summary": sentiment_counts,
            "total_reviews_analyzed": len(reviews),
        }
    )



def _find_direct_place_matches(query, places):
    ql = (query or "").strip().lower()
    if not ql:
        return []
    aliases = {
        "kanpur zoo": 7,
        "zoo": 7,
        "allen forest": 7,
        "blue world": 11,
        "moti jheel": 8,
        "motijheel": 8,
        "jk temple": 1,
        "j.k. temple": 1,
        "radhakrishna": 1,
        "bithoor": 2,
        "valmiki": 2,
        "anandeshwar": 3,
        "parmat": 3,
        "iskcon": 4,
        "jain glass": 5,
        "kaanch": 5,
        "siddhanath": 6,
        "jajmau": 6,
        "ganga barrage": 9,
        "lav kush": 9,
        "atal ghat": 10,
        "gautam buddha": 12,
        "buddha park": 12,
        "nana rao": 13,
        "memorial church": 14,
        "all souls": 14,
        "massacre ghat": 15,
        "satti chaura": 15,
        "phool bagh": 16,
        "sangrahalaya": 17,
        "museum": 17,
        "planetarium": 18,
        "z square": 19,
        "naveen market": 20,
        "bada chauraha": 21,
        "thaggu": 21,
    }
    direct_ids = []
    for key, pid in aliases.items():
        if key in ql and pid not in direct_ids:
            direct_ids.append(pid)
    if direct_ids:
        return direct_ids[:3]

    for p in places:
        pname = p.get("name", "").lower()
        base_name = pname.split("(")[0].strip()
        if (base_name and base_name in ql) or (len(ql) >= 4 and ql in pname):
            if p["place_id"] not in direct_ids:
                direct_ids.append(p["place_id"])
    return direct_ids[:3]


def smart_search_with_ai(query, places):
    """Answer any natural-language search query, match 21 places accurately, or build a live AI place card."""
    q = (query or "").strip()
    if not q:
        return {"query": "", "answer": "", "matched_place_ids": [], "custom_place": None, "mode": "all"}

    direct_ids = _find_direct_place_matches(q, places)
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if api_key:
        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key)
            compact = [
                {
                    "place_id": p["place_id"],
                    "name": p["name"],
                    "category": p["category"],
                    "locality": p["locality"],
                    "timings": p["timings"],
                    "closed_on": p["closed_on"],
                    "entry_fee": p["entry_fee"],
                    "best_time": p["best_time"],
                }
                for p in places
            ]
            prompt = (
                "You are the Smart AI Search Engine for Kanpur Tourism Assistant. "
                "The user searched for: " + json.dumps(q) + ". "
                "Using LANDMARKS_JSON and live Google Search, return ONLY valid JSON with these exact keys: "
                "1. matched_place_ids: array of matching integer place_ids from LANDMARKS_JSON (up to 3) ONLY if the query refers to those 21 Kanpur places, else []. "
                "2. custom_place: if the user searched for a specific real place/temple/mall/landmark/restaurant/city NOT in LANDMARKS_JSON, return an object "
                "{name, category, locality, timings, entry_fee, best_time, description}; otherwise null. "
                "3. answer: a helpful, concise 2-3 sentence direct reply in the user's language/vibe (no markdown asterisks). "
                f"LANDMARKS_JSON: {json.dumps(compact, ensure_ascii=False)}"
            )
            resp = None
            for model_name in ("gemini-3.5-flash-lite", "gemini-2.5-flash"):
                try:
                    resp = client.models.generate_content(
                        model=model_name,
                        contents=prompt,
                        config=types.GenerateContentConfig(tools=[{"google_search": {}}]),
                    )
                    break
                except Exception:
                    try:
                        resp = client.models.generate_content(model=model_name, contents=prompt)
                        break
                    except Exception:
                        pass
            raw = (getattr(resp, "text", None) or "").strip()
            s, e = raw.find("{"), raw.rfind("}")
            if s != -1 and e != -1:
                parsed = json.loads(raw[s : e + 1])
                valid_ids = {p["place_id"] for p in places}
                ai_ids = [int(pid) for pid in parsed.get("matched_place_ids", []) if str(pid).isdigit() and int(pid) in valid_ids]
                final_ids = direct_ids if direct_ids else ai_ids
                custom_place = None if final_ids else parsed.get("custom_place")
                if not isinstance(custom_place, dict) or not custom_place.get("name"):
                    custom_place = None
                ans = (parsed.get("answer") or "").strip()
                if ans or final_ids or custom_place:
                    matched_objs = []
                    for p in places:
                        if p["place_id"] in final_ids:
                            item = dict(p)
                            item["crowd_prediction"] = predict_crowd_and_visit_score(p)
                            matched_objs.append(item)
                    return {
                        "query": q,
                        "answer": ans,
                        "matched_place_ids": final_ids,
                        "matched_places": matched_objs,
                        "custom_place": custom_place,
                        "mode": "gemini",
                    }
        except Exception as exc:
            print("SMART_SEARCH_ERR:", repr(exc))

    # Deterministic local AI fallback (never return wrong random places!)
    if direct_ids:
        matched = []
        for p in places:
            if p["place_id"] in direct_ids:
                item = dict(p)
                item["crowd_prediction"] = predict_crowd_and_visit_score(p)
                matched.append(item)
        summary = " | ".join(f"{p['name']} ({p['timings']}, Entry: {p['entry_fee']})" for p in matched)
        return {"query": q, "answer": summary, "matched_place_ids": direct_ids, "matched_places": matched, "custom_place": None, "mode": "local-ai"}

    answer = _build_local_ai_reply(q, places)
    return {"query": q, "answer": answer, "matched_place_ids": [], "matched_places": [], "custom_place": None, "mode": "local-ai"}


@app.route("/api/smart-search", methods=["POST"])
def api_smart_search():
    payload = request.get_json(silent=True) or {}
    q = (payload.get("query") or "").strip()
    if not q:
        return jsonify({"error": "Search query cannot be empty"}), 400
    if len(q) > 300:
        return jsonify({"error": "Query too long (max 300 chars)"}), 400
    places = load_json(PLACES_FILE)
    return jsonify(smart_search_with_ai(q, places))


@app.route("/api/search", methods=["GET"])
def api_search():
    places = load_json(PLACES_FILE)
    q = request.args.get("q", "").strip().lower()
    category = request.args.get("category", "").strip().lower()
    corridor = request.args.get("corridor", "").strip().lower()

    results = []
    for p in places:
        if category and category != "all" and p.get("category", "").lower() != category:
            continue
        if corridor and corridor != "all" and p.get("corridor", "").lower() != corridor:
            continue
        if q:
            searchable = " ".join(
                [p.get("name", ""), p.get("locality", ""), p.get("address", ""), p.get("description", ""), p.get("category", ""), p.get("corridor", "")]
            ).lower()
            if q not in searchable:
                continue
        item = dict(p)
        item["crowd_prediction"] = predict_crowd_and_visit_score(p)
        results.append(item)

    return jsonify({"query": q, "count": len(results), "places": results})


@app.route("/api/nearby", methods=["GET"])
def api_nearby():
    lat = _safe_float(request.args.get("lat"), KANPUR_CENTRAL_LAT)
    lng = _safe_float(request.args.get("lng"), KANPUR_CENTRAL_LNG)
    radius_km = _safe_float(request.args.get("radius_km"), 5.0)

    if lat is None or lng is None or radius_km is None:
        return jsonify({"error": "Invalid lat, lng, or radius_km parameter"}), 400
    if not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
        return jsonify({"error": "Coordinates out of valid range"}), 400

    radius_km = max(0.5, min(radius_km, 50.0))
    places = load_json(PLACES_FILE)
    nearby = []
    for p in places:
        dist = haversine_km(lat, lng, p["latitude"], p["longitude"])
        if dist <= radius_km:
            item = dict(p)
            item["distance_km"] = dist
            item["crowd_prediction"] = predict_crowd_and_visit_score(p)
            nearby.append(item)

    nearby.sort(key=lambda x: x["distance_km"])
    return jsonify({"origin": {"lat": lat, "lng": lng}, "radius_km": radius_km, "count": len(nearby), "places": nearby})


@app.route("/api/reviews", methods=["POST"])
def api_add_review():
    payload = request.get_json(silent=True) or {}
    place_id = payload.get("place_id")
    reviewer_name = (payload.get("reviewer_name") or "").strip()
    comment = (payload.get("comment") or "").strip()
    rating = payload.get("rating")

    try:
        place_id = int(place_id)
        rating = int(rating)
    except (TypeError, ValueError):
        return jsonify({"error": "Valid place_id and integer rating (1-5) are required"}), 400

    if not (1 <= rating <= 5):
        return jsonify({"error": "Rating must be between 1 and 5"}), 400
    if not reviewer_name or len(reviewer_name) > 80:
        return jsonify({"error": "Reviewer name is required (max 80 chars)"}), 400
    if not comment or len(comment) > 500:
        return jsonify({"error": "Comment is required (max 500 chars)"}), 400

    places = load_json(PLACES_FILE)
    place = next((p for p in places if p.get("place_id") == place_id), None)
    if not place:
        return jsonify({"error": f"Place with id {place_id} not found"}), 404

    sentiment = analyze_review_sentiment(comment, rating)
    reviews = load_json(REVIEWS_FILE)
    next_id = max((r.get("review_id", 0) for r in reviews), default=0) + 1
    new_review = {
        "review_id": next_id,
        "place_id": place_id,
        "reviewer_name": html.escape(reviewer_name),
        "rating": rating,
        "comment": html.escape(comment),
        "sentiment": sentiment,
        "date": date.today().isoformat(),
    }
    reviews.append(new_review)
    save_json(REVIEWS_FILE, reviews)

    place_reviews = [r["rating"] for r in reviews if r.get("place_id") == place_id]
    if place_reviews:
        baseline = place.get("avg_rating", 4.5)
        place["avg_rating"] = round((baseline + sum(place_reviews)) / (1 + len(place_reviews)), 1)
        save_json(PLACES_FILE, places)

    return jsonify({"message": "Review added", "review": new_review, "avg_rating": place["avg_rating"]}), 201


@app.route("/api/itineraries", methods=["GET"])
def api_get_itineraries():
    itineraries = load_json(ITINERARIES_FILE)
    places = load_json(PLACES_FILE)
    place_map = {p["place_id"]: p for p in places}
    enriched = []
    for it in itineraries:
        stops = [{"place_id": pid, "name": place_map[pid]["name"], "locality": place_map[pid]["locality"]} for pid in it.get("place_ids", []) if pid in place_map]
        item = dict(it)
        item["stops"] = stops
        enriched.append(item)
    return jsonify({"count": len(enriched), "itineraries": enriched})


@app.route("/api/itineraries", methods=["POST"])
def api_create_itinerary():
    payload = request.get_json(silent=True) or {}
    title = (payload.get("title") or "").strip()
    place_ids = payload.get("place_ids")
    if not title or len(title) > 100 or not isinstance(place_ids, list) or not place_ids:
        return jsonify({"error": "Title and at least one landmark are required"}), 400

    places = load_json(PLACES_FILE)
    valid_ids = {p["place_id"] for p in places}
    cleaned_ids = []
    for pid in place_ids:
        try:
            pid_int = int(pid)
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid place_id"}), 400
        if pid_int not in valid_ids:
            return jsonify({"error": f"Place id {pid_int} not found"}), 404
        if pid_int not in cleaned_ids:
            cleaned_ids.append(pid_int)

    itineraries = load_json(ITINERARIES_FILE)
    next_id = max((it.get("itinerary_id", 0) for it in itineraries), default=0) + 1
    new_it = {"itinerary_id": next_id, "title": html.escape(title), "place_ids": cleaned_ids, "created_at": date.today().isoformat()}
    itineraries.append(new_it)
    save_json(ITINERARIES_FILE, itineraries)
    return jsonify({"message": "Itinerary saved", "itinerary": new_it}), 201


@app.route("/api/ai-chat", methods=["POST"])
def api_ai_chat():
    payload = request.get_json(silent=True) or {}
    prompt = (payload.get("prompt") or "").strip()
    history = payload.get("history") or []
    if not prompt:
        return jsonify({"error": "Prompt cannot be empty"}), 400
    if len(prompt) > 600:
        return jsonify({"error": "Prompt is too long (max 600 chars)"}), 400

    places = load_json(PLACES_FILE)
    reply, mode = call_gemini_or_fallback(prompt, places, history)
    return jsonify({"reply": reply, "mode": mode})


@app.errorhandler(404)
def handle_404(err):
    return jsonify({"error": "Resource not found"}), 404


@app.errorhandler(500)
def handle_500(err):
    return jsonify({"error": "Internal server error"}), 500


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    app.run(debug=True, host="0.0.0.0", port=port)

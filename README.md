# Kanpur Tourism Assistant — Upgraded Software-Engineer Edition

Built directly on your **Heritage Editorial Design** (`Playfair Display` + `DM Sans`, Warm Parchment + Forest Green + Gold + Dark Mode), upgraded with **Gemini AI Chatbot**, **Deep Learning Engine**, **Interactive Leaflet Map**, **Haversine GPS Nearby Search**, and **Custom Trip Planner**.

## Quick Setup (3 Steps)

1. **Copy your Images into `static/`:**
   Copy all your `.jpg` photos (`kanpur.jpg`, `jk temple.jpg`, `kanpur zoo.jpg`, `bithoor.jpg`, `laddoo.jpg`, etc.) into the `static/` folder of this project.
2. **Install Dependencies:**
   ```bash
   pip install -r requirements.txt
   ```
3. **(Optional) Add Gemini API Key:**
   Copy `.env.example` to `.env` and add `GEMINI_API_KEY=your_key` (if blank, the grounded Local AI Fallback Engine runs automatically!).
4. **Run the App:**
   ```bash
   python app.py
   ```
   Open **http://127.0.0.1:5000** in your browser.

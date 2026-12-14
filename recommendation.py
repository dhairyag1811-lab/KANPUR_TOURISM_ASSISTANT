import json
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


# PROJECT DATASET
BASE_DIR = Path(__file__).resolve().parent
DATA_FILE = BASE_DIR / "data" / "places.json"


# LOAD TOURIST PLACES
with open(DATA_FILE, "r", encoding="utf-8") as file:
    places = json.load(file)


# PREPARE PLACE DESCRIPTIONS
place_descriptions = []

for place in places:
    text = (
        place["name"] + " " +
        place["category"] + " " +
        place["description"] + " " +
        place["tags"]
    )

    place_descriptions.append(text)


# TRAIN CONTENT-BASED ML MODEL
vectorizer = TfidfVectorizer()
place_vectors = vectorizer.fit_transform(place_descriptions)


# RECOMMENDATION FUNCTION
def recommend_places(user_interest, top_n=5):

    if not user_interest.strip():
        return []

    user_vector = vectorizer.transform([user_interest])

    similarity_scores = cosine_similarity(
        user_vector,
        place_vectors
    ).flatten()

    recommended_indices = similarity_scores.argsort()[::-1]

    recommendations = []

    for index in recommended_indices:

        if similarity_scores[index] > 0:

            recommendations.append({
                "id": places[index]["id"],
                "name": places[index]["name"],
                "category": places[index]["category"],
                "description": places[index]["description"],
                "score": round(
                    float(similarity_scores[index]), 3
                )
            })

        if len(recommendations) >= top_n:
            break

    return recommendations


# TEST THE MODEL
if __name__ == "__main__":

    print("KANPUR TOURISM ML RECOMMENDATION SYSTEM")

    print("Total Tourist Places:", len(places))

    results = recommend_places("cricket sports stadium")

    print("\nRecommended Places:\n")

    for place in results:
        print(
            place["name"],
            "-",
            place["category"],
            "- Score:",
            place["score"]
        )
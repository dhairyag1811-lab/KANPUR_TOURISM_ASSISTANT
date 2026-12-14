import json
import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from models.dl_engine import (
    analyze_review_sentiment,
    predict_crowd_and_visit_score,
    recommend_by_interest,
    recommend_similar_places,
)
from models.storage import load_json


class TestDeepLearningEngine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data_path = os.path.join(os.path.dirname(__file__), "..", "data", "places.json")
        cls.places = load_json(data_path)

    def test_places_loaded(self):
        self.assertEqual(len(self.places), 21)

    def test_neural_sentiment_positive_and_negative(self):
        pos = analyze_review_sentiment("Peaceful and mesmerizing marble temple, loved it!", 5)
        neg = analyze_review_sentiment("Very dirty and crowded, worst experience.", 1)
        self.assertEqual(pos["label"], "Positive")
        self.assertEqual(neg["label"], "Negative")
        self.assertGreater(pos["score"], neg["score"])

    def test_recommend_similar_places(self):
        jk = self.places[0]
        sims = recommend_similar_places(jk, self.places, top_k=3)
        self.assertEqual(len(sims), 3)
        self.assertTrue(all(s["place_id"] != jk["place_id"] for s in sims))

    def test_recommend_by_interest(self):
        recs = recommend_by_interest("temples spiritual ganga", self.places, top_k=3)
        self.assertEqual(len(recs), 3)
        self.assertIn("match_pct", recs[0])

    def test_mlp_crowd_predictor(self):
        pred = predict_crowd_and_visit_score(self.places[0])
        self.assertIn(pred["crowd_level"], ("Low", "Moderate", "High", "Closed"))
        self.assertGreaterEqual(pred["visit_score"], 0)
        self.assertLessEqual(pred["visit_score"], 100)


if __name__ == "__main__":
    unittest.main()

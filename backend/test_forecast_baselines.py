from decimal import Decimal
import unittest
from backend.analytics_forecast import forecast_moving, forecast_weighted, compare_baselines

class BaselineComparisonTest(unittest.TestCase):
    def test_weighted_and_moving(self):
        self.assertEqual(forecast_moving([1, 2, 3]), Decimal(2))
        self.assertEqual(forecast_weighted([1, 2, 3]), Decimal(14)/6)
        self.assertIsNone(forecast_weighted([]))
        with self.assertRaises(ValueError): forecast_moving([1], 0)

    def test_coverage_and_minimum_are_mandatory(self):
        self.assertEqual(compare_baselines([1]*30, False), [])
        self.assertEqual(compare_baselines([1]*16, True), [])

    def test_chronological_metrics_and_zero_denominator(self):
        comparisons=compare_baselines([1]*14+[2,3,4], True)
        self.assertEqual([x["samples"] for x in comparisons], [3,3,3])
        self.assertEqual(comparisons[0]["mae"], "1.92")
        self.assertNotEqual(comparisons[0]["mae"], comparisons[2]["mae"])
        self.assertTrue(all(x["wape"] is None for x in compare_baselines([0]*17, True)))

if __name__ == "__main__": unittest.main()

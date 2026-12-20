import random
import unittest
from backend.engine import allocate,calculate,balances,settlement_plan,money_to_paise

def expense(**changes):
    return dict(dict(total_paise=200000, paid={1:100000,2:40000,3:60000}, method="equal",split_members=[1,2,3],custom={},percentages={},items=[],tax_paise=0,discount_paise=0),**changes)

class EngineTests(unittest.TestCase):
    def test_uneven_payers(self):
        result=calculate(expense(),[1,2,3])
        self.assertEqual(result["shares"],{1:66667,2:66667,3:66666})
        rows=balances([1,2,3],[result],[])
        self.assertEqual([r["balance_paise"] for r in rows],[33333,-26667,-6666])
        self.assertEqual(settlement_plan(rows),[{"from_id":2,"to_id":1,"amount_paise":26667},{"from_id":3,"to_id":1,"amount_paise":6666}])
    def test_custom(self):
        self.assertEqual(calculate(expense(method="custom",custom={1:80000,2:50000,3:70000}),[1,2,3])["shares"],{1:80000,2:50000,3:70000})
    def test_percent(self):
        self.assertEqual(calculate(expense(method="percentage",percentages={1:5000,2:3000,3:2000}),[1,2,3])["shares"],{1:100000,2:60000,3:40000})
    def test_itemized_tax(self):
        result=calculate(expense(method="itemized",total_paise=75600,paid={1:75600},tax_paise=3600,items=[{"name":"Biryani","amount_paise":24000,"members":[1]},{"name":"Noodles","amount_paise":18000,"members":[2]},{"name":"Paneer","amount_paise":30000,"members":[1,2,3]}]),[1,2,3])
        self.assertEqual(result["shares"],{1:35700,2:29400,3:10500})
    def test_itemized_discount(self):
        result=calculate(expense(method="itemized",total_paise=9000,paid={1:9000},discount_paise=1000,items=[{"name":"A","amount_paise":4000,"members":[1]},{"name":"B","amount_paise":6000,"members":[2]}]),[1,2,3])
        self.assertEqual(result["shares"],{1:3600,2:5400})
    def test_wrong_payer_sum(self):
        with self.assertRaises(ValueError): calculate(expense(paid={1:2}),[1,2,3])
    def test_foreign_member(self):
        with self.assertRaises(ValueError): calculate(expense(paid={99:200000}),[1,2,3])
    def test_empty_split(self):
        with self.assertRaises(ValueError): calculate(expense(split_members=[]),[1,2,3])
    def test_duplicate_split(self):
        with self.assertRaises(ValueError): calculate(expense(split_members=[1,1]),[1,2,3])
    def test_bad_percent(self):
        with self.assertRaises(ValueError): calculate(expense(method="percentage",percentages={1:9999}),[1,2,3])
    def test_bad_custom(self):
        with self.assertRaises(ValueError): calculate(expense(method="custom",custom={1:200001}),[1,2,3])
    def test_bad_item_total(self):
        with self.assertRaises(ValueError): calculate(expense(method="itemized",items=[{"name":"X","amount_paise":2,"members":[1]}]),[1,2,3])
    def test_invalid_decimal(self):
        for value in ("NaN","-9","1.001","infinite",1.2):
            with self.subTest(value=value),self.assertRaises(ValueError):money_to_paise(value)
    def test_decimal(self):
        self.assertEqual(money_to_paise("12.34"),1234)
    def test_rounding_ties(self):
        self.assertEqual(allocate(2,{3:1,2:1,1:1}),{1:1,2:1})
    def test_random_reconciliation(self):
        rng=random.Random(42)
        for _ in range(200):
            total=rng.randint(1,1000000)
            weights={i:rng.randint(1,100) for i in range(1,9)}
            shares=allocate(total,weights)
            paid=allocate(total,{i:rng.randint(1,100) for i in weights})
            rows=balances(list(weights),[{"paid":paid,"shares":shares}],[])
            plan=settlement_plan(rows)
            self.assertEqual(sum(shares.values()),total)
            self.assertEqual(sum(r["balance_paise"] for r in rows),0)
            self.assertTrue(all(r["balance_paise"]==0 for r in balances(list(weights),[{"paid":paid,"shares":shares}],plan)))

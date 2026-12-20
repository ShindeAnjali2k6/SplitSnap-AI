import unittest
from unittest.mock import patch
from backend import llm
MEMBERS=[{"id":1,"name":"Anjali"},{"id":2,"name":"Priya"}]
ITEMS=[{"name":"Tea","amount_paise":1000},{"name":"Cake","amount_paise":3000}]
class LlmTests(unittest.TestCase):
    def test_offline(self):
        result=llm.assign("Anjali: Tea; Everyone: Cake",MEMBERS,ITEMS,False)
        self.assertEqual(result["source"],"offline")
        self.assertEqual(result["assignments"],[{"item_index":0,"members":[1]},{"item_index":1,"members":[1,2]}])
    @patch("backend.llm.configured",return_value=True)
    @patch("backend.llm.call_model",return_value={"assignments":[{"item_index":0,"members":[1]}]})
    def test_live_model_mock(self,call,_):
        result=llm.assign("Anjali had the tea",MEMBERS,ITEMS,True)
        self.assertEqual(result["source"],"llm")
        self.assertEqual(result["unassigned"],1)
        self.assertNotIn("amount_paise",str(call.call_args))
    @patch("backend.llm.configured",return_value=True)
    @patch("backend.llm.call_model",return_value={"assignments":[{"item_index":0,"members":[99]}]})
    def test_hallucinated_member(self,call,_):
        result=llm.assign("Anjali: Tea",MEMBERS,ITEMS,True)
        self.assertEqual(result["source"],"fallback")
        self.assertEqual(result["assignments"][0]["members"],[1])
    @patch("backend.llm.configured",return_value=True)
    @patch("backend.llm.call_model",side_effect=ValueError("failure"))
    def test_provider_failure(self,call,_):
        self.assertEqual(llm.assign("Everyone: Tea",MEMBERS,ITEMS,True)["source"],"fallback")
    def test_unreadable_receipt(self):
        data=llm.validate_receipt({"items":[{"name":"Tea","amount":None}],"total":"20.00","tax":"0.00","discount":"0.00"})
        self.assertFalse(data["reconciled"])
        self.assertIsNone(data["items"][0]["amount_paise"])
    def test_receipt_wrong_sum(self):
        self.assertFalse(llm.validate_receipt({"items":[{"name":"Tea","amount":"10.00"}],"total":"20.00","tax":"0.00","discount":"0.00"})["reconciled"])
    def test_duplicate_assignment(self):
        with self.assertRaises(ValueError): llm.validate_assignments({"assignments":[{"item_index":0,"members":[1,1]}]},MEMBERS,ITEMS)

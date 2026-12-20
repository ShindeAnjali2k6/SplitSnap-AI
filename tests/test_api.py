import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from backend.database import Store
from backend.main import create_app

class ApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.store=Store(Path(self.tmp.name)/"test.db")
        self.client=TestClient(create_app(self.store))
        self.client.__enter__()
        self.group=self.client.post("/api/demo").json()
        self.path="/api/groups/"+str(self.group["id"])
    def tearDown(self):
        self.client.__exit__(None,None,None)
        self.tmp.cleanup()
    def test_sample(self):
        self.assertEqual(self.group["total_paise"],200000)
        self.assertEqual(self.group["outstanding_paise"],33333)
        self.assertEqual(len(self.group["settlements"]),2)
    def test_health_and_static(self):
        self.assertEqual(self.client.get("/api/health").json()["status"],"ok")
        self.assertIn("SplitSnap",self.client.get("/").text)
        self.assertEqual(self.client.get("/script.js").status_code,200)
        self.assertEqual(self.client.get("/assets/receipt-demo.png").status_code,200)
    def test_group_duplicate(self):
        self.assertEqual(self.client.post("/api/groups",json={"title":"Travel","members":["A","a"]}).status_code,422)
    def test_add_member(self):
        result=self.client.post(self.path+"/members",json={"name":"New friend"}).json()
        self.assertEqual(len(result["members"]),4)
        self.assertEqual(result["balances"][-1]["balance_paise"],0)
    def test_missing_group(self):
        self.assertEqual(self.client.get("/api/groups/999999").status_code,404)
    def draft(self):
        ids=[m["id"] for m in self.group["members"]]
        return {"title":"Lunch","total_paise":60000,"paid":{str(ids[0]):60000},"method":"equal","split_members":ids}
    def test_preview_save_persistence(self):
        draft=self.draft()
        response=self.client.post(self.path+"/preview",json=draft)
        self.assertEqual(response.status_code,200)
        self.assertEqual(sum(response.json()["shares"].values()),60000)
        self.assertEqual(self.client.get(self.path).json()["total_paise"],200000)
        result=self.client.post(self.path+"/expenses",json=draft)
        self.assertEqual(result.status_code,201)
        self.assertEqual(self.store.get(self.group["id"])["total_paise"],260000)
    def test_cross_group_member(self):
        draft=self.draft();draft["split_members"]=[999999]
        self.assertEqual(self.client.post(self.path+"/expenses",json=draft).status_code,422)
    def test_float_money(self):
        draft=self.draft();draft["total_paise"]=60000.0
        self.assertEqual(self.client.post(self.path+"/preview",json=draft).status_code,422)
    def test_payments_and_undo(self):
        p=self.group["settlements"][0]
        response=self.client.post(self.path+"/payments",json=p)
        self.assertEqual(response.status_code,201)
        result=response.json()
        self.assertEqual(result["outstanding_paise"],33333-p["amount_paise"])
        self.assertEqual(self.client.post(self.path+"/payments",json=p).status_code,422)
        self.assertEqual(self.client.delete(self.path+"/expenses/"+str(result["expenses"][0]["id"])).status_code,422)
        undo=self.client.delete(self.path+"/payments/"+str(result["payments"][0]["id"]))
        self.assertEqual(undo.json()["outstanding_paise"],33333)
    def test_receipt_consent(self):
        self.assertEqual(self.client.post("/api/receipt",files={"file":("a.png",b"fake","image/png")}).status_code,422)
    @patch("backend.llm.configured",return_value=True)
    def test_bad_signature(self,_):
        self.assertEqual(self.client.post("/api/receipt",files={"file":("a.png",b"fake","image/png")},data={"consent":"true"}).status_code,422)
    @patch("backend.llm.configured",return_value=True)
    @patch("backend.llm.call_model",return_value={"merchant":"Cafe","items":[{"name":"Tea","amount":"20.00"}],"tax":"0.00","discount":"0.00","total":"20.00"})
    def test_mock_receipt(self,call,_):
        image=(Path(__file__).parents[1]/"examples/receipt-demo.png").read_bytes()
        response=self.client.post("/api/receipt",files={"file":("receipt.png",image,"image/png")},data={"consent":"true"})
        self.assertEqual(response.status_code,200)
        self.assertTrue(response.json()["reconciled"])
        self.assertTrue(call.call_args.args[0][0]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,"))

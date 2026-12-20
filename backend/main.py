"""Typed FastAPI boundary for the local SplitSnap prototype."""
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from fastapi import FastAPI, HTTPException, File, Form, UploadFile
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StrictInt
from dotenv import load_dotenv
from .database import Store
from .engine import MAX_PAISE
from . import llm

ROOT=Path(__file__).resolve().parent.parent
load_dotenv(ROOT/".env")

class GroupRequest(BaseModel):
    title: str = Field(min_length=1,max_length=80)
    members: list[str] = Field(min_length=2,max_length=12)
class MemberRequest(BaseModel):
    name: str=Field(min_length=1,max_length=40)
class Item(BaseModel):
    name: str=Field(min_length=1,max_length=80)
    amount_paise: StrictInt=Field(ge=1,le=MAX_PAISE)
    members: list[int]=Field(default_factory=list,max_length=12)
class Expense(BaseModel):
    title: str=Field(min_length=1,max_length=80)
    total_paise: StrictInt=Field(ge=1,le=MAX_PAISE)
    paid: dict[int,StrictInt]
    method: Literal["equal","custom","percentage","itemized"]
    split_members: list[int]=Field(default_factory=list,max_length=12)
    custom: dict[int,StrictInt]=Field(default_factory=dict)
    percentages: dict[int,StrictInt]=Field(default_factory=dict)
    items: list[Item]=Field(default_factory=list,max_length=30)
    tax_paise: StrictInt=Field(default=0,ge=0,le=MAX_PAISE)
    discount_paise: StrictInt=Field(default=0,ge=0,le=MAX_PAISE)
class Payment(BaseModel):
    from_id: StrictInt
    to_id: StrictInt
    amount_paise: StrictInt=Field(ge=1)
class AssignmentRequest(BaseModel):
    text: str=Field(min_length=1,max_length=1500)
    items: list[Item]=Field(min_length=1,max_length=30)
    use_model: bool=False

def clean(value):
    value=value.strip()
    if not value or len(value)>80: raise ValueError("Enter a valid name.")
    return value

def create_app(store=None):
    db=store or Store()
    @asynccontextmanager
    async def lifespan(app):
        db.initialize()
        yield
    app=FastAPI(title="SplitSnap AI",version="1.0",lifespan=lifespan)
    def run(fn,*args):
        try: return fn(*args)
        except KeyError: raise HTTPException(404,"Group or record not found.")
        except ValueError as e: raise HTTPException(422,str(e))
    @app.get("/api/health")
    def health(): return {"status":"ok","llm_configured":bool(llm.configured())}
    @app.get("/api/groups")
    def groups(): return db.list()
    @app.post("/api/groups",status_code=201)
    def create(body:GroupRequest):
        try:
            names=[clean(n) for n in body.members]
            if any(len(n)>40 for n in names) or len(set(n.casefold() for n in names))!=len(names):
                raise ValueError("Use unique member names of up to 40 characters.")
            return db.get(db.create(clean(body.title),names))
        except ValueError as e: raise HTTPException(422,str(e))
    @app.post("/api/demo",status_code=201)
    def demo(): return db.get(db.create("Weekend getaway",["Anjali","Priya","Sneha"],True))
    @app.get("/api/groups/{group_id}")
    def group(group_id:int): return run(db.get,group_id)
    @app.post("/api/groups/{group_id}/members")
    def member(group_id:int,body:MemberRequest):
        return run(db.add_member,group_id,run(clean,body.name))
    @app.post("/api/groups/{group_id}/preview")
    def preview(group_id:int,body:Expense):
        return run(db.preview,group_id,body.model_dump())
    @app.post("/api/groups/{group_id}/expenses",status_code=201)
    def expense(group_id:int,body:Expense):
        draft=body.model_dump()
        draft["title"]=run(clean,draft["title"])
        return run(db.add_expense,group_id,draft)
    @app.delete("/api/groups/{group_id}/expenses/{expense_id}")
    def remove_expense(group_id:int,expense_id:int): return run(db.delete_expense,group_id,expense_id)
    @app.post("/api/groups/{group_id}/payments",status_code=201)
    def payment(group_id:int,body:Payment):
        return run(db.record_payment,group_id,body.model_dump())
    @app.delete("/api/groups/{group_id}/payments/{payment_id}")
    def undo(group_id:int,payment_id:int): return run(db.delete_payment,group_id,payment_id)
    @app.post("/api/groups/{group_id}/assign")
    def assign(group_id:int,body:AssignmentRequest):
        group=run(db.get,group_id)
        return llm.assign(body.text,group["members"],[item.model_dump() for item in body.items],body.use_model)
    @app.post("/api/receipt")
    def scan(file:UploadFile=File(...), consent:bool=Form(False)):
        if not consent: raise HTTPException(422,"Confirm that the receipt may be sent to the configured AI provider.")
        if not llm.configured(): raise HTTPException(422,"Set the API key and model in .env, or enter your receipt manually.")
        mime=file.content_type
        if mime not in {"image/jpeg","image/png","image/webp"}: raise HTTPException(422,"Use a JPG, PNG or WebP image.")
        image=file.file.read(5*1024*1024+1)
        if not image or len(image)>5*1024*1024: raise HTTPException(422,"Use an image of up to 5 MB.")
        valid=(mime=="image/png" and image[:8]==b"\x89PNG\r\n\x1a\n") or (mime=="image/jpeg" and image[:2]==b"\xff\xd8") or (mime=="image/webp" and image[:4]==b"RIFF" and image[8:12]==b"WEBP")
        if not valid: raise HTTPException(422,"File content does not match the selected image format.")
        return run(llm.receipt,image,mime)
    app.mount("/",StaticFiles(directory=ROOT/"frontend",html=True),name="frontend")
    return app
app=create_app()

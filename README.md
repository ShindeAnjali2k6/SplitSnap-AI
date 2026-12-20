# SplitSnap AI
**From a messy receipt to a fair, explainable settlement.**

A local, full-stack group expense assistant for friends, hostel roommates and trips. It separates **who paid** from **who owes**. Gemini can read a receipt image and suggest who consumed which items; Python, not the LLM, calculates all monetary amounts. Every AI suggestion is editable and must be reviewed before saving.

## Run on Windows (VS Code / PowerShell)

1. Extract the ZIP. Open the **SplitSnap** folder in VS Code, not its parent.
2. Open Terminal → New Terminal. Verify you have Python installed: `python --version`.
3. Create an isolated environment and install all dependencies. Let the install finish.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

4. Run the application:

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload
```

5. Open http://127.0.0.1:8000 in your browser. The first launch opens a fictional trip group. Leave the terminal running. Ctrl+C stops the server. FastAPI Swagger: http://127.0.0.1:8000/docs.

If the port is occupied, append `--port 8001` and open port 8001 instead. If FastAPI is missing, re-run the installation command and wait until installation finishes. Do not install packages into a different Python interpreter.

## Enable actual AI (optional, but recommended for an AI-role submission)

The manual workflow is fully usable before configuring Gemini. Sample data and the explicit offline syntax are **not** LLM output.

1. Open [Google AI Studio API keys](https://aistudio.google.com/apikey). Create or reuse your own Gemini API key, if available to your account. Keep it private; do not send it in chats or commit it to Git.
2. Stop Uvicorn. From SplitSnap's terminal, run:

```powershell
Copy-Item .env.example .env
```

3. Open the newly created `.env`, and fill in the key and supported **multimodal Gemini model ID** available in your account. Leave the URL as supplied. Example format (replace placeholders, not necessarily a current model ID):

```dotenv
LLM_API_KEY=your_private_key_here
LLM_MODEL=your_available_vision_capable_model_id
LLM_URL=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
```

4. Restart the server and refresh the browser. The header should say **AI configured**; this means the settings are present, not that authentication or quota has been verified.
5. Upload `examples/receipt-demo.png` in an itemized expense, select consent and click **Scan with AI**. Check that the model-extracted draft has three items (₹240, ₹180, ₹300), tax ₹36 and total ₹756. If the provider returns incorrect values, edit them. For natural language assignment, tick the consent option and ask: “Anjali ate the biryani, Priya had noodles, and the paneer was shared between all three.” Click Suggest, review, apply, preview and save. Use fictional names/receipt when testing.
6. If there is an error, inspect your model ID, internet connection, provider availability, API quota and key. You can continue by entering items manually or using Sample bill. Provider APIs/quotas can change; consult [Gemini OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai).

## Five-minute interview demo

### 1. The problem you proposed: uneven contributions
- Open Weekend getaway (or Try a demo trip).
- ₹2,000 spent across two purchases. Anjali paid ₹1,000; Priya ₹400; Sneha ₹600. Everyone shares equally.
- Exact shares: ₹666.67, ₹666.67, ₹666.66. Anjali should receive ₹333.33; Priya owes ₹266.67, Sneha owes ₹66.66.
- Click Record payment only to simulate a completed external payment in this **fictional** group, confirm, and inspect updated balances. Undo returns the ledger to the prior state. The app never transfers real funds.

### 2. The personalized restaurant bill
- Create a new group with Anjali, Priya and Sneha. Click Load sample receipt.
- Biryani ₹240 → Anjali; Noodles ₹180 → Priya; Paneer ₹300 → everyone. Tax ₹36.
- Sample defaults to Anjali paying the full ₹756. Change payer contributions or click Full for another member.
- Click Calculate & verify. Correct shares: ₹357, ₹294, ₹105 (tax allocated proportionally).
- Try editing the tax to ₹35 without changing the confirmed total. The server should reject the discrepancy. Restore ₹36 and preview again.
- Try an explicit offline assignment: `Anjali: Biryani; Priya: Noodles; Everyone: Paneer`. This works without an API key. If live AI is configured, use the free-form sentence above instead.
- Save the verified result. See expenses, balance changes, and settlement suggestions. Reload the page and verify they persist.

### 3. More split types
- Add a ₹1,000 expense: payer Anjali ₹1,000, Custom shares ₹500/₹300/₹200.
- Try Percent 50/30/20 (amounts must total exactly 100%).
- Try Equal with only two friends selected. Amount paid and amount owed remain independent.
- Try a payer total that differs from the bill; saving is blocked.
- Export a group's JSON summary or copy the settlement plan for sharing.

## Architecture and files

```text
Browser (HTML/CSS/JS)
  |  JSON / optional image multipart upload
FastAPI (backend/main.py)
  |-- receipt/assignment suggestions --> Gemini (backend/llm.py)
  |-- validated amounts --> pure engine (backend/engine.py)
  |-- group transactions --> SQLite (backend/database.py)
  +-- response --> browser's editable preview / dashboard
```

| File | Purpose |
| --- | --- |
| frontend/index.html | Accessible forms, dialogs, dashboard and receipt editor |
| frontend/style.css | Responsive interface, component styles, balance visuals |
| frontend/script.js | API requests, UI rendering, draft verification and interactions |
| backend/main.py | Pydantic validation, REST endpoints, static files |
| backend/engine.py | Integer-paise arithmetic, weighted allocations, balance and settlement algorithms |
| backend/database.py | Four SQLite tables; atomic group, expense and payment writes |
| backend/llm.py | Multimodal extraction, validated AI assignment, explicit offline fallback |
| tests/ | 35 automated tests including 200 randomized reconciliation cases |
| examples/receipt-demo.png | Fictional receipt for repeatable tests; not a real purchase |

## How the technical core works

1. Convert rupees to integer paise so ₹0.01 is exact. For each expense, payer contributions must equal the total.
2. Calculate each member's share (equal / exact custom / basis points / item assignment).
3. Largest-remainder algorithm: use integer division, then distribute remaining paise by largest fractional remainder; ties use ascending member ID. For ₹100 / 3, 33.34 + 33.33 + 33.33 = 100 exactly.
4. With item splits, divide line costs among selected consumers. Allocate the tax/discount-adjusted total proportionally to their item subtotals. The bill must reconcile.
5. For every member: **balance = amount paid − fair share + external payments sent − external payments received**. Positives receive money and negatives owe money. Group balances always sum to zero.
6. Greedily match the largest debtor with the largest creditor and transfer the smaller outstanding amount in the suggestion. This simplifies transfers; it is not guaranteed to produce a global mathematical minimum.
7. When recording an external payment, check the live debtor/creditor balances inside a database write transaction. This rejects stale or excessive recordings. Undo records in reverse order.
8. The LLM extracts and proposes only. It never performs calculations, sends funds or saves expense records. All item/member IDs and AI amounts are validated. Human review remains essential.

## Run automated tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -v
```

Tests cover all split modes; exact decimal arithmetic; bad sums; duplicate and foreign member IDs; partial payments and undo; API/SQLite persistence; consent and file format; simulated AI success, failure and hallucination. The AI provider is **mocked** in automated tests, so successful tests do not establish live model accuracy.

## Interview preparation — learn it, then make it yours

Be transparent that you used AI coding assistance. Understand every function before submission. Do these small live-code exercises yourself:
- Trace `allocate()` on ₹100 split among three people. Change the test to use four.
- Change a default fictional expense in `database.py`, write a test for the expected balances.
- Add a test rejecting a custom split with a 1-paise discrepancy.
- Find where the REST request model is validated and where the business rule rejects mismatched payer contributions.
- Explain what happens if Gemini invents a person: `validate_assignments()` rejects the answer, the assistant tries explicitly labeled offline syntax.
- Explain why this uses a real LLM only where ambiguity exists, and normal code where correctness matters.
- Show the provider error path and a working manual fallback.
- Rehearse a one-minute demo and a live change to one style or business rule; do not claim features/test results you did not personally verify.

Suggested resume bullet **after you have run and understood it**:
> Built SplitSnap AI, a FastAPI/SQLite group expense assistant that combines multimodal receipt extraction and editable natural-language item assignment with deterministic integer-paise splitting, multi-payer reconciliation and simplified settlement suggestions.

## Limits / privacy
Local single-user prototype, not production-ready. No authentication, shared device sync, payment processing, bookings, bank/UPI integration or multiple currencies. Keep the server on localhost, not a public IP. SQLite stores confirmed group names, expense records and external payment records locally; delete the local database with the server stopped if you want to reset all data. The model provider receives the image only when you consent; review its data policy and remove private details before upload. The original image is not saved by SplitSnap. AI can misread receipts; the manual review is mandatory. The app currently handles INR only and expects explicit user confirmation of external payments.

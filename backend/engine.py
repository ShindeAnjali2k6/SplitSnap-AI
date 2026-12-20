"""Pure expense arithmetic. All amounts are integer paise, never binary floats."""
from decimal import Decimal, InvalidOperation

MAX_PAISE = 100_000_000  # Rs 10 lakh per expense, an explicit demo limit.


def money_to_paise(value):
    """Strictly parse decimal rupee strings returned by a model."""
    if not isinstance(value, str):
        raise ValueError("Amount must be a decimal string.")
    try:
        amount = Decimal(value.strip())
        if not amount.is_finite() or amount < 0 or amount > Decimal(MAX_PAISE) / 100:
            raise ValueError("Amount out of range.")
        paise = amount * 100
        if paise != paise.to_integral_value():
            raise ValueError("Amount has more than two decimal places.")
        return int(paise)
    except (InvalidOperation, ValueError):
        raise ValueError("Invalid rupee amount.")


def valid_members(ids, members, required=True):
    if (required and not ids) or len(set(ids)) != len(ids) or not set(ids).issubset(members):
        raise ValueError("Choose valid, distinct group members.")
    return list(ids)


def amount_map(values, members):
    if not set(values).issubset(members):
        raise ValueError("One of the participants is not in this group.")
    if any(type(amount) is not int or not 0 <= amount <= MAX_PAISE for amount in values.values()):
        raise ValueError("Amounts must be non-negative integer paise.")
    return {key: amount for key, amount in values.items() if amount}


def allocate(total, weights):
    """Largest-remainder allocation; ties resolved by ascending member ID.

    This guarantees exact reconciliation even when a rupee cannot be evenly split.
    """
    if type(total) is not int or total < 0:
        raise ValueError("Invalid allocation total.")
    if not weights or any(type(w) is not int or w < 0 for w in weights.values()):
        raise ValueError("Invalid allocation weights.")
    denominator = sum(weights.values())
    if not denominator:
        raise ValueError("At least one participant must have positive weight.")
    result = {}
    fractions = []
    for key, weight in weights.items():
        quotient, remainder = divmod(total * weight, denominator)
        result[key] = quotient
        fractions.append((remainder, key))
    # Distribute any extra paise to the largest fractional remainders.
    remaining = total - sum(result.values())
    for _, key in sorted(fractions, key=lambda pair: (-pair[0], pair[1]))[:remaining]:
        result[key] += 1
    return {key: amount for key, amount in result.items() if amount}


def calculate(expense, members):
    """Validate a draft; return payer contributions, shares and audit details."""
    member_ids = set(members)
    total = expense["total_paise"]
    if type(total) is not int or not 0 < total <= MAX_PAISE:
        raise ValueError("Expense total must be positive and within the demo limit.")
    paid = amount_map(expense["paid"], member_ids)
    if sum(paid.values()) != total:
        raise ValueError("Payer contributions must add up exactly to the bill total.")
    method = expense["method"]
    details = []
    if method == "equal":
        ids = valid_members(expense["split_members"], member_ids)
        shares = allocate(total, {m: 1 for m in ids})
    elif method == "custom":
        shares = amount_map(expense["custom"], member_ids)
        if sum(shares.values()) != total:
            raise ValueError("Custom shares must add up exactly to the bill total.")
    elif method == "percentage":
        basis_points = amount_map(expense["percentages"], member_ids)
        if sum(basis_points.values()) != 10_000:
            raise ValueError("Percentages must add up to exactly 100.00%.")
        shares = allocate(total, basis_points)
    elif method == "itemized":
        base = {m: 0 for m in members}
        subtotal = 0
        if not expense["items"]:
            raise ValueError("Add at least one receipt item.")
        for item in expense["items"]:
            cost = item["amount_paise"]
            if type(cost) is not int or not 0 < cost <= MAX_PAISE:
                raise ValueError("Each item must have a positive amount.")
            ids = valid_members(item["members"], member_ids)
            parts = allocate(cost, {m: 1 for m in ids})
            for m, value in parts.items():
                base[m] += value
            subtotal += cost
            details.append({"name": item["name"], "amount_paise": cost, "shares": parts})
        tax, discount = expense["tax_paise"], expense["discount_paise"]
        if tax < 0 or discount < 0 or subtotal + tax - discount != total:
            raise ValueError("Items + tax/fees - discount must equal the confirmed bill total.")
        # Distribute the net total according to each person's item subtotal.
        # Equivalent to proportional net adjustment, with auditable exact rounding.
        shares = allocate(total, base)
    else:
        raise ValueError("Unknown split method.")
    if sum(shares.values()) != total:
        raise ValueError("Internal reconciliation failed.")
    return {"total_paise": total, "paid": paid, "shares": shares, "method": method, "item_details": details}


def balances(members, expenses, payments):
    """Positive balance = should receive money; negative = should pay."""
    rows = {m: {"paid_paise": 0, "share_paise": 0, "sent_paise": 0, "received_paise": 0} for m in members}
    for expense in expenses:
        for m, v in expense["paid"].items(): rows[int(m)]["paid_paise"] += v
        for m, v in expense["shares"].items(): rows[int(m)]["share_paise"] += v
    for payment in payments:
        rows[payment["from_id"]]["sent_paise"] += payment["amount_paise"]
        rows[payment["to_id"]]["received_paise"] += payment["amount_paise"]
    for m, row in rows.items():
        row["member_id"] = m
        row["balance_paise"] = row["paid_paise"] - row["share_paise"] + row["sent_paise"] - row["received_paise"]
    if sum(row["balance_paise"] for row in rows.values()) != 0:
        raise ValueError("Ledger does not reconcile.")
    return list(rows.values())


def settlement_plan(rows):
    """Greedily match debtors with creditors. Simplifies, not globally minimizes, transfers."""
    debtors = sorted([[row["member_id"], -row["balance_paise"]] for row in rows if row["balance_paise"] < 0], key=lambda x: (-x[1], x[0]))
    creditors = sorted([[row["member_id"], row["balance_paise"]] for row in rows if row["balance_paise"] > 0], key=lambda x: (-x[1], x[0]))
    if sum(x[1] for x in debtors) != sum(x[1] for x in creditors):
        raise ValueError("Ledger does not reconcile.")
    result = []
    i = j = 0
    while i < len(debtors) and j < len(creditors):
        amount = min(debtors[i][1], creditors[j][1])
        result.append({"from_id": debtors[i][0], "to_id": creditors[j][0], "amount_paise": amount})
        debtors[i][1] -= amount
        creditors[j][1] -= amount
        if debtors[i][1] == 0: i += 1
        if creditors[j][1] == 0: j += 1
    return result

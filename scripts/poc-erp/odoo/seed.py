# Loads one demo month into a real Odoo 19 database, the way a mill would have recorded it.
# Run inside the Odoo container with `odoo shell` (see scripts/poc-erp/odoo/README section in run.ts).
# ALL DATA IS DEMO DATA. Reads /seed/*.csv written by export-seed.ts; writes /seed/api_key.txt.
import csv
import datetime

SEED = "/seed"
month = open(f"{SEED}/month.txt").read().strip()


def rows(name):
    with open(f"{SEED}/{name}.csv", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


receipts, stocks, production = rows("goods_receipts"), rows("stock_statement"), rows("production_log")
y, m = map(int, month.split("-"))
first = datetime.datetime(y, m, 1)
prev_end = first - datetime.timedelta(hours=1)  # opening survey, last evening of the previous month
next_first = datetime.datetime(y + (m == 12), m % 12 + 1, 1)
month_end = next_first - datetime.timedelta(hours=2)  # closing survey, last evening of the month


def at(day, hour, minute=0):
    return datetime.datetime.strptime(day, "%Y-%m-%d").replace(hour=hour, minute=minute)


company = env.company
if env["stock.picking"].search_count([("origin", "=", receipts[0]["GR_No"])]):
    print(f"Odoo already holds {month}; nothing to do.")
    raise SystemExit(0)

company.name = "Kaveri Steel Ltd [DEMO]"
wh = env["stock.warehouse"].search([("company_id", "=", company.id)], limit=1)
wh.name = "Kaveri Steel Works"
stock_loc = wh.lot_stock_id
supplier_loc = env.ref("stock.stock_location_suppliers")
customer_loc = env.ref("stock.stock_location_customers")


def uom(xmlid, name):
    return env.ref(xmlid, raise_if_not_found=False) or env["uom.uom"].search([("name", "=", name)], limit=1)


T, KG, M3, UNITS = uom("uom.product_uom_ton", "t"), uom("uom.product_uom_kgm", "kg"), uom("uom.product_uom_cubic_meter", "m³"), uom("uom.product_uom_unit", "Units")

# Weighbridge ticket: not a standard Odoo field; mills add it with Studio. Here: a manual custom field + view.
if not env["ir.model.fields"].search([("model", "=", "stock.picking"), ("name", "=", "x_weighbridge_ticket")]):
    env["ir.model.fields"].create({
        "model_id": env["ir.model"]._get("stock.picking").id, "name": "x_weighbridge_ticket",
        "field_description": "Weighbridge ticket", "ttype": "char", "state": "manual",
    })
    for ref, kind in (("stock.view_picking_form", "form"), ("stock.vpicktree", "list")):
        env["ir.ui.view"].create({
            "name": f"stock.picking.{kind}.weighbridge", "type": kind, "model": "stock.picking", "inherit_id": env.ref(ref).id,
            "arch": "<xpath expr=\"//field[@name='origin']\" position=\"after\"><field name=\"x_weighbridge_ticket\"/></xpath>",
        })

NAMES = {
    "COKCOAL": "Coking coal (imported)", "PCICOAL": "PCI coal", "COKEPUR": "Met coke 25-80 mm", "LIMEST": "Limestone BF grade",
    "DOLO": "Dolomite SMS grade", "SCRAP": "HMS 1&2 steel scrap", "IRONORE": "Iron ore fines 63% Fe", "NATGAS": "Natural gas (pipeline)",
    "HOTMETAL": "Hot metal", "CRUDE": "Crude steel (slab)", "HRC": "Hot-rolled coil, CN 7208", "TAR": "Coal tar (by-product)",
    "STAT-001": "A4 copier paper", "LUB-220": "Gear oil ISO VG 220",
}
LOT_TRACKED = {"COKCOAL", "PCICOAL", "COKEPUR", "LIMEST", "DOLO", "SCRAP", "IRONORE"}
_products = {}


def product(code):
    if code not in _products:
        p = env["product.product"].search([("default_code", "=", code)], limit=1)
        if not p:
            storable = code not in ("NATGAS", "STAT-001", "LUB-220")
            p = env["product.product"].create({
                "name": NAMES[code], "default_code": code, "type": "consu", "is_storable": storable,
                "uom_id": (M3 if code == "NATGAS" else UNITS if code == "STAT-001" else T).id,
                "tracking": "lot" if code in LOT_TRACKED else "none",
            })
        _products[code] = p
    return _products[code]


_partners = {}


def partner(name):
    if name not in _partners:
        _partners[name] = env["res.partner"].search([("name", "=", name)], limit=1) or env["res.partner"].create({"name": name, "is_company": True})
    return _partners[name]


def lot(p, name):
    if p.tracking != "lot" or not name:
        return env["stock.lot"]
    return env["stock.lot"].search([("product_id", "=", p.id), ("name", "=", name)], limit=1) or env["stock.lot"].create(
        {"product_id": p.id, "name": name, "company_id": company.id})


def backdate(moves, when):
    moves.write({"date": when})
    moves.move_line_ids.write({"date": when})


def transfer(kind, p, qty, unit, when, partner_name, lot_name="", origin="", ticket="", note=""):
    src, dst, ptype = (supplier_loc, stock_loc, wh.in_type_id) if kind == "in" else (stock_loc, customer_loc, wh.out_type_id)
    picking = env["stock.picking"].create({
        "picking_type_id": ptype.id, "partner_id": partner(partner_name).id, "origin": origin,
        "location_id": src.id, "location_dest_id": dst.id, "scheduled_date": when,
        "x_weighbridge_ticket": ticket or False, "note": note or False,
        "move_ids": [(0, 0, {"product_id": p.id, "product_uom_qty": qty, "product_uom": unit.id,
                             "location_id": src.id, "location_dest_id": dst.id})],
    })
    picking.action_confirm()
    picking.action_assign()
    move = picking.move_ids
    move.quantity = qty
    the_lot = lot(p, lot_name)
    if the_lot:
        move.move_line_ids.write({"lot_id": the_lot.id})
    move.picked = True
    res = picking.with_context(skip_backorder=True, skip_sms=True).button_validate()
    if picking.state != "done":
        raise Exception(f"{origin or picking.name} not validated: {res}")
    picking.date_done = when
    backdate(picking.move_ids, when)
    return picking


def count(p, qty, when, lot_name):
    """Stockyard survey posted as an inventory adjustment (sets the counted quantity)."""
    before = env["stock.move"].search([], order="id desc", limit=1).id or 0
    quants = env["stock.quant"].search([("product_id", "=", p.id), ("location_id", "=", stock_loc.id)])
    if not quants:
        quants = env["stock.quant"].with_context(inventory_mode=True).create(
            {"product_id": p.id, "location_id": stock_loc.id, "lot_id": lot(p, lot_name).id or False, "inventory_quantity": qty})
    else:
        for i, q in enumerate(quants.sorted("id")):
            q.with_context(inventory_mode=True).write({"inventory_quantity": qty if i == len(quants) - 1 else 0})
    quants.filtered("inventory_quantity_set").action_apply_inventory()
    backdate(env["stock.move"].search([("id", ">", before), ("is_inventory", "=", True)]), when)


yymm = month[2:4] + month[5:7]
print("Opening stockyard survey...")
for s in stocks:
    count(product(s["Material_Code"]), float(s["Opening_Stock_t"]), prev_end, f"OPENING-{yymm}")
count(product("TAR"), 400.0, prev_end, "")

print(f"Goods receipts ({len(receipts)})...")
for r in receipts:
    p = product(r["Material_Code"])
    unit = {"KG": KG, "NM3": M3}.get(r["UoM"], T)
    weighed = r["Quantity"] != ""
    # Not weighed: the storekeeper posts the supplier's delivery-note quantity and no ticket.
    qty = float(r["Quantity"]) if weighed else 25.0
    ticket = r["Weighbridge_or_RR"] if weighed and r["Weighbridge_or_RR"] not in ("", "-") else ""
    note = r["Remark"] + (" (quantity from supplier delivery note)" if not weighed else "")
    transfer("in", p, qty, unit, at(r["Posting_Date"], 9, 30), r["Vendor"], r["Lot"], r["GR_No"], ticket, note)
transfer("in", product("STAT-001"), 40, UNITS, at(f"{month}-03", 11), "Office Mart", origin="PO-OFFICE-1")
transfer("in", product("LUB-220"), 0.8, T, at(f"{month}-11", 11), "Lubes Co", origin="PO-MAINT-7")

print(f"Manufacturing orders ({len(production)} days)...")
for d in production:
    for code, col in (("HOTMETAL", "Hot_Metal_t"), ("CRUDE", "Crude_Steel_t"), ("HRC", "HRC_t")):
        qty = float(d[col])
        mo = env["mrp.production"].create({"product_id": product(code).id, "product_qty": qty, "product_uom_id": T.id,
                                           "date_start": at(d["Date"], 6), "origin": f"Daily production log {d['Date']}"})
        mo.action_confirm()
        mo.qty_producing = qty
        mo._set_qty_producing()
        mo.button_mark_done()
        if mo.state != "done":
            raise Exception(f"{mo.name} not done")
        mo.date_finished = at(d["Date"], 18)
        backdate(mo.move_finished_ids | mo.move_raw_ids, at(d["Date"], 18))
    if float(d["Tar_Sold_t"]) > 0:
        transfer("out", product("TAR"), float(d["Tar_Sold_t"]), T, at(d["Date"], 15), "Demo Chemicals [DEMO]", origin=f"SO-TAR-{d['Date']}")

print("Closing stockyard survey...")
for s in stocks:
    count(product(s["Material_Code"]), float(s["Closing_Stock_t"]), month_end, f"CLOSING-{yymm}")

# Least privilege: a dedicated user for the connector, with an API key (expires in 30 days).
user = env["res.users"].search([("login", "=", "carbonledger")], limit=1) or env["res.users"].create({
    "name": "CarbonLedger connector", "login": "carbonledger",
    "group_ids": [(6, 0, [env.ref("stock.group_stock_user").id, env.ref("mrp.group_mrp_user").id])],
})
key = env["res.users.apikeys"].with_user(user)._generate(None, "CarbonLedger connector (demo)", datetime.datetime.now() + datetime.timedelta(days=30))
with open(f"{SEED}/api_key.txt", "w") as f:
    f.write(key)
env.cr.commit()
print(f"Done: {month} loaded into Odoo. API key for user 'carbonledger' written to /seed/api_key.txt")

"""Release-gate scenarios. All records are fictional and confined to disposable PostgreSQL."""
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
import os
import random
import unittest
from unittest.mock import patch

import psycopg
from expo_api import create_api
from benefits_snapshot import period_comparison, snapshot
from psycopg.rows import dict_row

D = Decimal
CENT = D(".01")
def cents(v):
    return v.quantize(CENT, rounding=ROUND_HALF_UP)


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_expo_test"), "requires disposable *_expo_test database")
class ReleaseEdges(unittest.TestCase):
    def setUp(self):
        self.client = create_api().test_client()
        self.hid = self.post("/households", {"name": self._testMethodName}, 201)["id"]
        self.root = f"/households/{self.hid}"
        self.pid = self.member("Fixture member")

    def post(self, path, payload, status=200):
        result = self.client.post("/api/v1" + path, json=payload)
        self.assertEqual(result.status_code, status, (path, result.json))
        return result.json

    def get(self, path, status=200):
        result = self.client.get("/api/v1" + path)
        self.assertEqual(result.status_code, status, (path, result.json))
        return result.json

    def member(self, name):
        return str(self.post(self.root + "/people", {"name": name}, 201)["id"])

    def source(self, kind, category, name):
        path = self.root + ("/income-sources" if kind == "income" else "/expense-tags")
        response = self.client.post("/api/v1" + path, json={"category":category,"name":name})
        self.assertIn(response.status_code, (200,201), response.json)

    def income(self, amount="100", day="2026-05-10", category="gig", name="Payout", person=None, status=201):
        self.source("income",category,name)
        return self.post(self.root+"/records/income",{"person":person or self.pid,"date":day,"category":category,"note":name,"amount":str(amount)},status)

    def expense(self, amount="12", day="2026-05-10", category="work", name="Supplies", person=None, status=201):
        self.source("expense",category,name)
        return self.post(self.root+"/records/expense",{"person":person or self.pid,"date":day,"category":category,"tag":name,"note":"","amount":str(amount)},status)

    def miles(self, work="20", total="80", day="2026-05-10", person=None, status=201):
        return self.post(self.root+"/records/mileage",{"person":person or self.pid,"date":day,"work_miles":str(work),"total_miles":str(total)},status)

    def report(self, extra=""):
        return self.get(f"/dashboard?household={self.hid}&start=2026-05-01&end=2026-05-31"+extra)

    def history(self, kind="income"):
        return self.get(self.root+f"/history/2026-05?end=2026-05-31&kind={kind}")["records"]

    def test_randomized_household_oracle_reconciles_all_reporting_surfaces(self):
        # Seeded independent Decimal oracle; 20 members with varied wage/gig/other,
        # deductions, refunds, missing/zero/partial/full mileage, and archived records.
        rng=random.Random(56131)
        oracle=[]
        for i in range(20):
            pid=self.pid if i==0 else self.member(f"Household fixture {i}")
            pay,gig,other=[D(rng.randrange(1,100000))/100 for _ in range(3)]
            costs,vehicle=[D(rng.randrange(-10000,20000) or 1)/100 for _ in range(2)]
            for category,amount in zip(("paycheck","gig","other"),(pay,gig,other)):
                self.income(amount,category=category,name=f"{category} source",person=pid)
            self.expense(costs,person=pid)
            self.expense(vehicle,category="vehicle",name="Repairs",person=pid)
            total=(None,D(0),D(100),D(100),D(100))[i%5]
            work=(D(0),D(0),D(0),D(39),D(100))[i%5]
            if total is not None:
                self.miles(work,total,person=pid)
            if i%7==6:
                self.post(self.root+f"/people/{pid}/archive",{"confirm":"yes"})
                continue
            oracle.append((pay+gig+other,costs,vehicle,work,total or D(0)))
        household_work=sum(row[3] for row in oracle)
        household_total=sum(row[4] for row in oracle)
        gross=sum(row[0] for row in oracle)
        actual=sum(costs+cents(vehicle*household_work/household_total) for _,costs,vehicle,_,_ in oracle)
        standard=sum(costs+cents(work*D(".7625")) for _,costs,_,work,_ in oracle)
        recorded=sum(costs+vehicle for _,costs,vehicle,_,_ in oracle)
        report=self.report("&rate=.7625")
        for method,deduction in (("actual",actual),("mileage",standard)):
            option=report["vehicle_comparison"][method]
            self.assertEqual(tuple(D(option[k]) for k in ("gross","business_expenses","net")),(gross,deduction,gross-deduction))
        self.assertFalse(report["mileage_missing"])
        statement=self.get(self.root+"/history/2026-05/summary?end=2026-05-31")
        self.assertEqual(tuple(D(statement[k]) for k in ("gross","business_expenses","net","recorded_expenses")),(gross,actual,gross-actual,recorded))
        self.assertFalse(statement["mileage_missing"])
        weeks=self.get(self.root+"/weekly-sheet?year=2026")["weeks"]
        self.assertEqual(sum(D(w["gross"] or 0) for w in weeks),gross)
        self.assertEqual(sum(D(w["expenses"] or 0) for w in weeks),recorded)
        for kind,expected in (("income",gross),("expense",recorded)):
            groups=self.get(self.root+f"/recent-source-weeks?kind={kind}&as_of=2026-05-31")["groups"]
            self.assertEqual(sum(D(g["total"]) for g in groups),expected)
            for group in groups:
                self.assertEqual(sum(D(w["total"]) for w in group["weeks"]),D(group["total"]))
                self.assertEqual(sum(w["count"] for w in group["weeks"]),group["count"])

    def test_monthly_average_uses_each_month_not_annual_mileage_allocation(self):
        # Independently calculate months with very different work-use ratios,
        # expense-only months, an empty month, and a cutoff inside the current month.
        self.income("1000",day="2026-01-02")
        self.expense("100",day="2026-01-02",category="vehicle",name="Gas")
        self.miles("10","100",day="2026-01-02")
        self.income("800",day="2026-02-02")
        self.expense("20",day="2026-02-02",category="vehicle",name="Gas")
        self.miles("250","250",day="2026-02-02")
        self.expense("30",day="2026-03-02")
        self.income("50",day="2026-05-02",category="paycheck")
        self.income("500",day="2026-05-25",category="paycheck")
        report=self.get(f"/dashboard?household={self.hid}&start=2026-01-01&end=2026-05-10")
        expected={"2026-01":D("990"),"2026-02":D("780"),"2026-03":D("-30"),"2026-04":D("0"),"2026-05":D("50")}
        self.assertEqual({r["month"]:D(r["net"]) for r in report["monthly"]},expected)
        self.assertEqual(D(report["year_to_date_average"]["net"]),cents(sum(expected.values())/5))
        self.assertEqual(D(report["trailing_average"]["net"]),cents((D(780)-30)/3))
        self.assertEqual(report["history_months"],["2026-01","2026-02","2026-03","2026-05"])
        self.assertEqual(report["partial_month"],"2026-05")

    def test_invalid_json_values_never_commit(self):
        self.income()
        path="/api/v1"+self.root+"/records/income"
        for payload in (None, [], 5, "text", {"person":True}, {"person":[]}, {"person":None}, {"amount":1.23}, {"amount":{"dollars":"4"}}):
            with self.subTest(payload=payload):
                if payload is None:
                    response=self.client.post(path,data="null",content_type="application/json")
                else:
                    response=self.client.post(path,json=payload)
                self.assertEqual(response.status_code,400,response.json)
        self.assertEqual(self.report()["gross"],"100.00")

    def test_truncated_json_and_content_type_and_payload_limits(self):
        path="/api/v1"+self.root+"/records/income"
        for payload,content_type,expected in (('{"amount":','application/json',400),('amount=50','application/x-www-form-urlencoded',415),('{"note":"'+("x"*9000)+'"}','application/json',413)):
            with self.subTest(expected=expected):
                r=self.client.post(path,data=payload,content_type=content_type)
                self.assertEqual(r.status_code,expected,r.json)
        self.assertEqual(self.history(),[])

    def test_cross_origin_and_untrusted_host_are_rejected(self):
        path="/api/v1"+self.root+"/people"
        for headers in ({"Origin":"https://outside.test"},{"Sec-Fetch-Site":"cross-site"},{"Origin":"null"}):
            self.assertEqual(self.client.post(path,json={"name":"Unwanted"},headers=headers).status_code,403)
        self.assertEqual(self.client.post(path,json={"name":"Unwanted"},base_url="https://outside.test").status_code,400)
        self.assertEqual(len(self.report()["rows"]),1)

    def test_api_headers_on_success_and_failure(self):
        for path in ("/api/v1/dashboard", "/api/v1/unknown", "/api/v1/dashboard?rate=NaN"):
            r=self.client.get(path)
            self.assertEqual(r.headers["Cache-Control"],"no-store")
            self.assertEqual(r.headers["X-Content-Type-Options"],"nosniff")
            self.assertEqual(r.headers["X-Frame-Options"],"DENY")
            self.assertEqual(r.headers["Referrer-Policy"],"no-referrer")

    def test_money_boundaries_for_both_record_types(self):
        for amount in ("999999999999.99","-999999999999.99",".01","-.01"):
            self.income(amount)
            self.expense(amount,name=f"cost {amount}")
        for amount in ("1000000000000","-1000000000000","-0.00","1.234","Infinity","++1","１２"," 1","1.","1\n"):
            with self.subTest(amount=amount):
                self.income(amount,status=400)
                self.expense(amount,status=400)
        self.assertEqual(self.report()["gross"],"0.00")
        self.assertEqual(self.report()["business_expenses"],"0.00")
        self.assertEqual(len(self.history()),4)
        self.assertEqual(len(self.history("expense")),4)

    def test_invalid_dates_preserve_original_records(self):
        self.income()
        for bad in ("2026-02-29","2026-04-31","2026-00-10","2026-13-01","0000-01-01","10000-01-01","nonsense",""):
            with self.subTest(day=bad):
                self.income(day=bad,status=400)
                self.expense(day=bad,status=400)
                self.miles(day=bad,status=400)
        self.assertEqual(self.report()["gross"],"100.00")
        self.assertEqual(self.history("expense"),[])
        self.assertEqual(self.history("mileage"),[])

    def test_mileage_invalid_numeric_and_work_greater_than_total(self):
        for work,total in (("1","0"),("-.01","10"),("0","-1"),("NaN","1"),("1","Inf"),("1.234","10"),("1000000000000","1000000000000"),("100.01","100")):
            with self.subTest(work=work,total=total):
                self.miles(work,total,status=400)
        self.assertEqual(self.history("mileage"),[])

    def test_mileage_rate_validation_and_decimal_equivalence(self):
        self.income()
        self.miles("100","100")
        for bad in ("0","-0.1","1000",".76251","foo","1e-1","NaN"):
            self.get(f"/dashboard?household={self.hid}&start=2026-05-01&end=2026-05-31&vehicle_method=mileage&rate="+bad,400)
        a=self.report("&vehicle_method=mileage&rate=.7625")
        b=self.report("&vehicle_method=mileage&rate=0.7625")
        self.assertEqual(a["net"],"23.75")
        self.assertEqual(a["net"],b["net"])

    def test_unknown_household_person_and_record_ids_do_not_mutate(self):
        self.income()
        entry=self.history()[0]["id"]
        for invalid in ("0","-1","1e2","9223372036854775808","999999999999999999999","foo"):
            self.get(f"/dashboard?household={invalid}",400)
            self.post(self.root+"/records/income/remove",{"entry":invalid,"confirm":"yes"},400)
        for nonexistent in ("9223372036854775807",):
            self.post(self.root+"/records/income/remove",{"entry":nonexistent,"confirm":"yes"},400)
        self.post(self.root+"/records/income/remove",{"entry":str(entry),"confirm":"no"},400)
        self.assertEqual(self.report()["gross"],"100.00")

    def test_missing_source_and_wrong_category_are_rejected_on_update(self):
        self.income()
        self.source("income","other","Different category")
        entry=self.history()[0]["id"]
        base={"entry":str(entry),"date":"2026-05-12","category":"gig","amount":"75","note":"Different category"}
        self.post(self.root+"/records/income/update",base,400)
        self.post(self.root+"/records/income/update",base|{"note":"Unregistered"},400)
        self.assertEqual(self.history()[0]["entry_date"],"2026-05-10")
        self.assertEqual(self.report()["gross"],"100.00")

    def test_unicode_and_sql_like_labels_are_data_not_sql(self):
        labels=["O'Reilly; DROP TABLE people; --","🚲 Delivery","Ångström","a"*120]
        for name in labels:
            self.income("1.01",name=name)
        for name in (""," "*10,"a"*121,"a\0b"):
            self.post(self.root+"/income-sources",{"category":"gig","name":name},400)
        self.assertEqual(self.report()["gross"],"4.04")
        self.assertCountEqual([e["note"] for e in self.history()],labels)

    def test_removing_archived_record_fails_and_restore_preserves_amount(self):
        self.income()
        key=str(self.history()[0]["id"])
        self.post(self.root+f"/people/{self.pid}/archive",{"confirm":"yes"})
        self.post(self.root+"/records/income/remove",{"entry":key,"confirm":"yes"},400)
        self.assertEqual(self.report()["gross"],"0.00")
        self.post(self.root+f"/people/{self.pid}/restore",{})
        self.assertEqual(self.report()["gross"],"100.00")

    def test_database_outage_does_not_report_success_and_recovers(self):
        self.income()
        with patch("expo_api.connection",side_effect=psycopg.OperationalError("fixture outage")):
            r=self.client.get("/api/v1/dashboard")
            self.assertEqual(r.status_code,503)
            self.assertNotIn("fixture outage",r.json["error"])
            self.post(self.root+"/records/income",{"person":self.pid,"date":"2026-05-10","category":"gig","note":"Payout","amount":"50"},503)
        self.assertEqual(self.report()["gross"],"100.00")

    def test_transaction_rollback_after_write_before_commit(self):
        from expo_api import add_record
        self.income()
        def fail_after_write(*args,**kwargs):
            add_record(*args,**kwargs)
            raise psycopg.OperationalError("simulated failure before commit")
        body={"person":self.pid,"date":"2026-05-11","category":"gig","note":"Payout","amount":"20"}
        with patch("expo_api.add_record",side_effect=fail_after_write):
            self.post(self.root+"/records/income",body,503)
        self.assertEqual(self.report()["gross"],"100.00")
        self.post(self.root+"/records/income",body,201)
        self.assertEqual(self.report()["gross"],"120.00")

    def test_reminder_limit_and_idempotent_exact_retry(self):
        for i in range(20):
            label=f"Pay {i}"
            self.source("income","paycheck",label)
            payload={"person":self.pid,"label":label,"kind":"income","cadence":"weekly","record_category":"paycheck","matching_note":label}
            self.post(self.root+"/reminders",payload,201)
        self.post(self.root+"/reminders",payload,201)
        self.source("income","paycheck","Pay 20")
        self.post(self.root+"/reminders",payload|{"label":"Pay 20","matching_note":"Pay 20"},400)
        self.assertEqual(len(self.get(self.root+"/reminders")["reminders"]),20)

    def test_benefits_missing_mileage_and_explicit_offsetting_income(self):
        self.income("100")
        self.income("-100")
        with psycopg.connect(row_factory=dict_row) as conn:
            periods=snapshot(conn,self.hid,"ID",1,today=date(2026,5,31))
        self.assertEqual(periods[0]["reason"],"no_income_records")
        self.assertEqual(periods[1]["status"],"under_limit")
        self.assertEqual(periods[1]["amount_below"],"1836.00")

    def test_benefits_business_loss_does_not_offset_other_member_wages(self):
        spouse=self.member("Wage earner")
        self.income("1800",category="paycheck",person=spouse)
        self.expense("200")
        with psycopg.connect(row_factory=dict_row) as conn:
            result=snapshot(conn,self.hid,"ID",1,today=date(2026,5,31))[1]
        self.assertEqual(result["reason"],"review_business_loss")
        self.assertEqual(result["status"],"not_enough_info")
        self.assertEqual(result["loss_members"], [{"person_id": int(self.pid), "person_name": "Fixture member"}])
        self.assertEqual(result["review_estimate"]["monthly_income"], "1800.00")
        self.assertEqual(result["review_estimate"]["status"], "under_limit")
        self.assertEqual(result["review_estimate"]["amount_below"], "36.00")

    def test_business_loss_review_filters_member_month_category_and_history_colors(self):
        other = self.member("Other member")
        archived = self.member("Archived member")
        self.income("100", category="gig", name="Review gig")
        self.income("900", category="paycheck", name="Review wages")
        self.expense("200", name="Review costs")
        self.income("300", person=other, name="Other gig")
        self.expense("10", person=other, name="Other cost")
        self.expense("900", person=archived, name="Archived cost")
        self.post(self.root+f"/people/{archived}/archive", {"confirm":"yes"})
        self.income("100", day="2026-04-10", category="paycheck")
        self.income("2500", day="2026-03-10", category="paycheck")
        self.income("30", day="2026-06-10", name="Future gig")
        query = self.root+"/history/2026-05?end=2026-05-31&person="+self.pid
        self.assertEqual([r["note"] for r in self.get(query+"&kind=income&business_only=1")["records"]], ["Review gig"])
        self.assertEqual([r["tag"] for r in self.get(query+"&kind=expense")["records"]], ["Review costs"])
        self.assertEqual(len(self.get(query+"&kind=income")["records"]), 2)
        self.assertEqual(self.get(self.root+f"/history/2026-05?end=2026-05-31&person={archived}&kind=expense")["records"], [])
        foreign_household=self.post("/households",{"name":"Unrelated fixture"},201)["id"]
        foreign=self.post(f"/households/{foreign_household}/people",{"name":"Unrelated person"},201)["id"]
        self.assertEqual(self.get(self.root+f"/history/2026-05?end=2026-05-31&person={foreign}&kind=income")["records"], [])
        self.get(query+"&kind=expense&business_only=1",400)
        self.get(self.root+"/history/2026-05?end=2026-05-31&person=invalid&kind=income",400)
        from ledger_report import time_summary
        with psycopg.connect(row_factory=dict_row) as conn:
            compare=lambda first,last,ongoing,rows,has_income: period_comparison("ID",1,first,last,ongoing,rows,has_income)
            history=time_summary(conn,self.hid,date(2026,5,31),D(".76"),today=date(2026,5,31),benefits=compare)
        statuses={m["month"]:m["benefits"] for m in history["monthly"] if "benefits" in m}
        self.assertEqual(statuses["2026-03"]["status"],"over_limit")
        self.assertEqual(statuses["2026-04"]["status"],"under_limit")
        self.assertEqual(statuses["2026-05"]["reason"],"review_business_loss")
        self.assertEqual(statuses["2026-05"]["loss_members"],[{"person_id":int(self.pid),"person_name":"Fixture member"}])
        self.assertNotIn("2026-06",statuses)
        self.assertNotIn("2026-02",statuses)

    def test_empty_pages_and_invalid_pagination(self):
        self.income()
        for endpoint in (self.root+"/history/2026-05?end=2026-05-31&kind=income",self.root+"/weekly-sheet?year=2026&week=2026-05-04",self.root+"/recent-source-weeks?kind=income&as_of=2026-05-31&week=2026-05-04&category=gig&source=payout"):
            with self.subTest(endpoint=endpoint):
                data=self.get(endpoint+"&offset=999999")
                self.assertEqual(data["records"],[])
                self.assertIsNone(data["next_offset"])
                for offset in ("-1","1.5","1000000","NaN"):
                    self.get(endpoint+"&offset="+offset,400)

    def test_invalid_report_windows_and_types(self):
        for query in ("start=2026-05-02&end=2026-05-01","start=bad","end=0001-12-31","end=9999-01-01","vehicle_method=both","vehicle_method=mileage"):
            self.get(f"/dashboard?household={self.hid}&"+query,400)
        for month in ("2026-00","2026-13","2026-5","0000-01","2027-01"):
            self.get(self.root+f"/history/{month}?end=2026-05-31",400)
        self.get(self.root+"/weekly-sheet?year=2026&week=2026-05-05",400)
        self.get(self.root+"/recent-source-weeks?kind=mileage&as_of=2026-05-31",400)


    def test_source_label_internal_whitespace_is_consistent_with_grouping(self):
        for kind,category,path in (("income","gig","/income-sources"),("expense","work","/expense-tags")):
            with self.subTest(kind=kind):
                self.source(kind,category,"Community Works")
                self.source(kind,category,"Community   Works")
                self.source(kind,category,"community\tworks")
                self.source(kind,category,"Community\u00a0Works")
                choices=self.get(self.root+path+"?category="+category)["sources"]
                self.assertEqual(choices,["Community Works"])
        self.source("income","other","Community Works")
        self.assertEqual(self.get(self.root+"/income-sources?category=other")["sources"],["Community Works"])
        self.income("3",name="Community\u00a0 Works")
        self.expense("7",name="Community\tWorks")
        for kind,total in (("income","3.00"),("expense","7.00")):
            groups=self.get(self.root+f"/recent-source-weeks?kind={kind}&as_of=2026-05-31")["groups"]
            group=next(g for g in groups if g["category"] in ("gig","work"))
            self.assertEqual((group["source"],group["total"]),("community works",total))
            records=self.get(self.root+f"/recent-source-weeks?kind={kind}&as_of=2026-05-31&week=2026-05-04&category={group['category']}&source=community+works")
            self.assertEqual(len(records["records"]),1)

    def test_recurring_income_cannot_target_unregistered_source(self):
        payload={"person":self.pid,"label":"Expected wages","kind":"income",
                 "cadence":"weekly","record_category":"paycheck","matching_note":"Not registered"}
        self.post(self.root+"/reminders",payload,400)
        self.assertEqual(self.get(self.root+"/reminders")["reminders"],[])
        self.source("income","gig","Not registered")
        self.post(self.root+"/reminders",payload,400)
        self.source("income","paycheck","Not registered")
        self.post(self.root+"/reminders",payload | {"matching_note":" not\u00a0 registered "},201)
        self.post(self.root+"/reminders",payload | {"matching_note":"NOT REGISTERED"},201)
        reminders=self.get(self.root+"/reminders")["reminders"]
        self.assertEqual(len(reminders),1)
        self.assertEqual(reminders[0]["matching_note"],"Not registered")

    def test_normalization_migration_preserves_historical_ledger_and_reminder_rows(self):
        from pathlib import Path
        self.source("income","gig","Existing Source")
        self.source("expense","work","Existing Source")
        with psycopg.connect() as conn:
            for table,category in (("income_sources","gig"),("expense_tags","work")):
                # Simulate pre-migration source table entries.
                conn.execute(f"ALTER TABLE income_optimizer.{table} DISABLE TRIGGER normalize_saved_source")
                conn.execute(f"INSERT INTO income_optimizer.{table}(household_id,category,name) VALUES (%s,%s,'Existing   Source')",(self.hid,category))
                conn.execute(f"ALTER TABLE income_optimizer.{table} ENABLE TRIGGER normalize_saved_source")
            conn.execute("INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source) VALUES (%s,'2026-05-09','gig',12,'Existing   Source')",(self.pid,))
            conn.execute("INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description,tag) VALUES (%s,'2026-05-09','work',4,'Receipt','Existing   Source')",(self.pid,))
            conn.execute("INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,record_category,rolling) VALUES (%s,'Legacy existing','income','EXISTING   SOURCE','weekly','2026-05-10','gig',true),(%s,'Legacy unsaved','income','Later  Work','weekly','2026-05-10','gig',true)",(self.pid,self.pid))
            conn.execute("INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source) VALUES (%s,'2026-05-08','gig',8,'EXISTING SOURCE')",(self.pid,))
            conn.execute("INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description,tag) VALUES (%s,'2026-05-08','work',3,'Receipt','EXISTING SOURCE')",(self.pid,))
        before=[self.history(),self.history("expense")]
        with psycopg.connect() as conn:
            reminders_before=conn.execute("SELECT * FROM income_optimizer.entry_reminders WHERE person_id=%s ORDER BY id",(self.pid,)).fetchall()
        for _ in range(2):
            with psycopg.connect(autocommit=True) as conn:
                conn.execute(Path("db/canonical_saved_sources.sql").read_text())
        self.assertEqual(before,[self.history(),self.history("expense")])
        with psycopg.connect() as conn:
            self.assertEqual(reminders_before,conn.execute("SELECT * FROM income_optimizer.entry_reminders WHERE person_id=%s ORDER BY id",(self.pid,)).fetchall())
        statement=self.get(self.root+"/history/2026-05/summary?end=2026-05-31")
        self.assertEqual(statement["income"],[{"kind":"gig","label":"Existing Source","amount":"20.00"}])
        self.assertEqual(statement["expenses"],[{"kind":"work","label":"Existing Source","amount":"7.00"}])
        self.assertCountEqual(self.get(self.root+"/income-sources?category=gig")["sources"],["Existing Source","Later Work"])
        self.assertEqual(self.get(self.root+"/expense-tags?category=work")["sources"],["Existing Source"])
        from entry_reminders import list_reminders
        with psycopg.connect(row_factory=dict_row) as conn:
            rows=list_reminders(conn,self.hid,date(2026,5,10))["reminders"]
            self.assertEqual({r["label"]:r["status"] for r in rows},{"Legacy existing":"upcoming","Legacy unsaved":"due_today"})
            conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)",(date(2026,5,10),))
            self.assertEqual(conn.execute("SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s",(self.hid,)).fetchone()["missing_count"],1)
            conn.rollback()

    def test_lost_response_retry_reuses_request_identity(self):
        # Release reliability contract: same operation identity on a
        # retry after a committed response was lost must not create another
        # payment. Different identities may intentionally log identical amounts.
        self.source("income","gig","Payout")
        path="/api/v1"+self.root+"/records/income"
        payload={"person":self.pid,"date":"2026-05-10","category":"gig","note":"Payout","amount":"50"}
        headers={"Idempotency-Key":"fixture-lost-response-1"}
        first=self.client.post(path,json=payload,headers=headers)
        self.assertEqual(first.status_code,201)
        # The first request committed; pretend the client never received it.
        retry=self.client.post(path,json=payload,headers=headers)
        self.assertIn(retry.status_code,(200,201))
        self.assertEqual(self.report()["gross"],"50.00")
        different=self.client.post(path,json=payload,headers={"Idempotency-Key":"fixture-lost-response-2"})
        self.assertEqual(different.status_code,201)
        self.assertEqual(self.report()["gross"],"100.00")


if __name__=="__main__":
    unittest.main()

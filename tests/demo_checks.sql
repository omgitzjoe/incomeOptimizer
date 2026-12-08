-- Run after loading IncomeOpt_data.sql in a disposable demo database.
CREATE TEMPORARY TABLE checks (ok INT NOT NULL CHECK (ok = 1));
INSERT INTO checks SELECT COUNT(*)=3 FROM users;
INSERT INTO checks SELECT COUNT(*)=1 FROM user_income_summary WHERE user_id=1 AND Paycheck_Income=1500 AND Other_Income=75 AND Net_Self_Employed_Income=615;
INSERT INTO checks SELECT COUNT(*)=1 FROM user_income_summary WHERE user_id=2 AND Net_Self_Employed_Income=110;
INSERT INTO checks SELECT COUNT(*)=1 FROM user_deductable_expenses WHERE user_id=2 AND DeductibleExpenses=40;
INSERT INTO checks SELECT COUNT(*)=1 FROM standard_vs_actual WHERE user_id=1 AND ActualExpenses=60 AND StandardDeduction=70;
INSERT INTO checks SELECT COUNT(*)=1 FROM standard_vs_actual WHERE user_id=3 AND ActualExpenses=0 AND StandardDeduction=0;
INSERT INTO checks SELECT COUNT(*)=1 FROM medicaid WHERE user_id=1 AND Monthly > `Limit`;
INSERT INTO checks SELECT COUNT(*)=1 FROM medicaid WHERE user_id=2 AND Monthly <= `Limit`;
INSERT INTO checks SELECT COUNT(*)=1 FROM medicaid WHERE user_id=3 AND `Limit` IS NULL;
DROP TEMPORARY TABLE checks;

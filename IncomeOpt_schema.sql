-- MySQL 8.4. Run once against a NEW, empty database selected by the client.
-- No records, DROPs, account grants, or machine-specific definers.

CREATE TABLE users (
  `user_id` int NOT NULL AUTO_INCREMENT,
  `first_name` varchar(45) DEFAULT NULL,
  `last_name` varchar(45) DEFAULT NULL,
  `household_size` int DEFAULT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE income_limits_medicaid (
  `household_size` int NOT NULL,
  `monthly_limit` decimal(10,2) DEFAULT NULL,
  PRIMARY KEY (`household_size`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE actual_veh_expenses (
  `expense_id` int NOT NULL AUTO_INCREMENT,
  `expense_amount` decimal(7,2) NOT NULL,
  `expense_date` date DEFAULT NULL,
  `description` varchar(45) DEFAULT NULL,
  `user_id` int NOT NULL,
  PRIMARY KEY (`expense_id`),
  KEY ix_user_date (user_id, `expense_date`),
  CONSTRAINT `fk_actual_veh_expenses_users1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE mileage (
  `mileage_id` int NOT NULL AUTO_INCREMENT,
  `work_miles` decimal(8,2) DEFAULT NULL,
  `total_miles` decimal(8,2) DEFAULT NULL,
  `mileage_week` date NOT NULL,
  `user_id` int NOT NULL,
  PRIMARY KEY (`mileage_id`),
  KEY ix_user_date (user_id, `mileage_week`),
  CONSTRAINT `fk_mileage_users1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE other_income (
  `otherincome_id` int NOT NULL AUTO_INCREMENT,
  `payment` decimal(7,2) NOT NULL,
  `payment_date` date DEFAULT NULL,
  `source` varchar(45) DEFAULT NULL,
  `user_id` int NOT NULL,
  PRIMARY KEY (`otherincome_id`),
  KEY ix_user_date (user_id, `payment_date`),
  CONSTRAINT `fk_other_income_users` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE other_work_expenses (
  `work_exp_id` int NOT NULL AUTO_INCREMENT,
  `amount` decimal(7,2) NOT NULL,
  `date` date NOT NULL,
  `description` varchar(45) DEFAULT NULL,
  `user_id` int NOT NULL,
  PRIMARY KEY (`work_exp_id`),
  KEY ix_user_date (user_id, `date`),
  CONSTRAINT `fk_other_work_expenses_users1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE paycheck_employed (
  `paycheck_id` int NOT NULL AUTO_INCREMENT,
  `payment` decimal(7,2) DEFAULT NULL,
  `pay_date` date DEFAULT NULL,
  `employer` varchar(45) DEFAULT NULL,
  `user_id` int NOT NULL,
  PRIMARY KEY (`paycheck_id`),
  KEY ix_user_date (user_id, `pay_date`),
  CONSTRAINT `fk_paycheck_employed_users1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE self_employed (
  `self_emp_id` int NOT NULL AUTO_INCREMENT,
  `payment` decimal(6,2) NOT NULL,
  `payment_date` date NOT NULL,
  `platform` varchar(45) NOT NULL,
  `user_id` int NOT NULL,
  PRIMARY KEY (`self_emp_id`),
  KEY ix_user_date (user_id, `payment_date`),
  CONSTRAINT `fk_self_employed_users1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Aggregate each source before joining so multiple entries do not multiply totals.
CREATE SQL SECURITY INVOKER VIEW current_year_work_totals AS
SELECT u.user_id, CONCAT(u.first_name, ' ', u.last_name) AS user_name,
       COALESCE(v.amount, 0) AS vehicle_expenses,
       COALESCE(e.amount, 0) AS other_expenses,
       COALESCE(m.work, 0) AS work_miles,
       ROUND(COALESCE(v.amount * (m.work / NULLIF(m.total, 0)), 0), 2) AS allocated_vehicle_expenses
FROM users AS u
LEFT JOIN (
    SELECT user_id, SUM(expense_amount) AS amount
    FROM actual_veh_expenses
    WHERE `expense_date` >= MAKEDATE(YEAR(CURRENT_DATE), 1)
      AND `expense_date` < MAKEDATE(YEAR(CURRENT_DATE) + 1, 1)
    GROUP BY user_id
) AS v ON v.user_id = u.user_id
LEFT JOIN (
    SELECT user_id, SUM(work_miles) AS work, SUM(total_miles) AS total
    FROM mileage
    WHERE `mileage_week` >= MAKEDATE(YEAR(CURRENT_DATE), 1)
      AND `mileage_week` < MAKEDATE(YEAR(CURRENT_DATE) + 1, 1)
    GROUP BY user_id
) AS m ON m.user_id = u.user_id
LEFT JOIN (
    SELECT user_id, SUM(amount) AS amount
    FROM other_work_expenses
    WHERE `date` >= MAKEDATE(YEAR(CURRENT_DATE), 1)
      AND `date` < MAKEDATE(YEAR(CURRENT_DATE) + 1, 1)
    GROUP BY user_id
) AS e ON e.user_id = u.user_id;

CREATE SQL SECURITY INVOKER VIEW user_deductable_expenses AS
SELECT user_id, user_name, vehicle_expenses AS Vehicle_Expenses,
       other_expenses AS `Other Office Expenses`,
       allocated_vehicle_expenses + other_expenses AS DeductibleExpenses
FROM current_year_work_totals;

-- Preserve the prototype's comparison rate. It is not a current tax rate.
CREATE SQL SECURITY INVOKER VIEW standard_vs_actual AS
SELECT user_id, user_name AS `User`, allocated_vehicle_expenses AS ActualExpenses,
       ROUND(work_miles * 0.70, 2) AS StandardDeduction
FROM current_year_work_totals;

CREATE SQL SECURITY INVOKER VIEW user_income_summary AS
SELECT u.user_id, w.user_name AS `User`,
       COALESCE(o.amount, 0) AS Other_Income,
       COALESCE(p.amount, 0) AS Paycheck_Income,
       COALESCE(s.amount, 0) - w.allocated_vehicle_expenses - w.other_expenses AS Net_Self_Employed_Income
FROM users AS u
JOIN current_year_work_totals AS w ON w.user_id = u.user_id
LEFT JOIN (
    SELECT user_id, SUM(payment) AS amount
    FROM other_income
    WHERE `payment_date` >= MAKEDATE(YEAR(CURRENT_DATE), 1)
      AND `payment_date` < MAKEDATE(YEAR(CURRENT_DATE) + 1, 1)
    GROUP BY user_id
) AS o ON o.user_id = u.user_id
LEFT JOIN (
    SELECT user_id, SUM(payment) AS amount
    FROM paycheck_employed
    WHERE `pay_date` >= MAKEDATE(YEAR(CURRENT_DATE), 1)
      AND `pay_date` < MAKEDATE(YEAR(CURRENT_DATE) + 1, 1)
    GROUP BY user_id
) AS p ON p.user_id = u.user_id
LEFT JOIN (
    SELECT user_id, SUM(payment) AS amount
    FROM self_employed
    WHERE `payment_date` >= MAKEDATE(YEAR(CURRENT_DATE), 1)
      AND `payment_date` < MAKEDATE(YEAR(CURRENT_DATE) + 1, 1)
    GROUP BY user_id
) AS s ON s.user_id = u.user_id;

-- Legacy classroom calculation only; not an eligibility determination.
-- Keep values numeric for comparisons. The seven-month divisor is a demo assumption.
CREATE SQL SECURITY INVOKER VIEW medicaid AS
SELECT t.user_id, t.total_income AS Total_Income,
       ROUND(t.total_income / 7, 2) AS Monthly, l.monthly_limit AS `Limit`
FROM (
    SELECT user_id, Other_Income + Paycheck_Income + Net_Self_Employed_Income AS total_income
    FROM user_income_summary
) AS t
JOIN users AS u ON u.user_id = t.user_id
LEFT JOIN income_limits_medicaid AS l ON l.household_size = u.household_size;

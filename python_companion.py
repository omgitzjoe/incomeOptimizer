import os
import mysql.connector

required = ("DB_USER", "DB_PASSWORD", "DB_NAME")
missing = [name for name in required if not os.environ.get(name)]
if missing:
    raise SystemExit("Set these local environment variables: " + ", ".join(missing))

conn = mysql.connector.connect(
    host=os.environ.get("DB_HOST", "127.0.0.1"),
    port=int(os.environ.get("DB_PORT", "3306")),
    user=os.environ["DB_USER"],
    password=os.environ["DB_PASSWORD"],
    database=os.environ["DB_NAME"],
)
cursor = conn.cursor()
#functions
def seeUsers():
    cursor.execute("Select user_id, concat(first_name,' ',last_name) from users")
    rows = cursor.fetchall()
    print()
    for row in rows:
        print(row[0],row[1])
    print()

def seeChosenUsers(users):
    print("\nSelected Users:")
    for user in users:
        cursor.execute("SELECT CONCAT(first_name, ' ', last_name) FROM users WHERE user_id = %s", (user,))
        result = cursor.fetchone()
        print(f"User {user}: {result[0] if result and result[0] else 'Not Found'}\n")

def errorMsg():
    print('Please enter valid input\n')
#showIncome
def showIncome(users):
    print()
    total_other_income = 0
    total_paycheck_income = 0
    total_self_employed = 0
    for user in users:
        cursor.execute("SELECT * FROM user_income_summary WHERE user_id = %s", (user,))
        result = cursor.fetchone()
        if result:
            name = result[1]
            other_income = result[2] if result[2] is not None else 0
            paycheck_income = result[3] if result[3] is not None else 0
            self_employed_income = result[4] if result[4] is not None else 0
            print(f"--- Individual Totals ---")
            print(f"User: {name},Other Income: ${other_income:.2f}")
            print(f"Paycheck Income: ${paycheck_income:.2f}")
            print(f"Self-Employed Income (Net): ${self_employed_income:.2f}")
            total_other_income += other_income
            total_paycheck_income += paycheck_income
            total_self_employed += self_employed_income
        else:
            print(f"No income summary found for user ID {user}.")
    if len(users) > 1:
        print("\n--- Combined Totals ---")
        print(f"Total Other Income: ${total_other_income:.2f}")
        print(f"Total Paycheck Income: ${total_paycheck_income:.2f}")
        print(f"Total Self-Employed Income (Net): ${total_self_employed:.2f}")
        print(f"Total Income: ${(total_other_income+total_paycheck_income+total_self_employed):.2f}")

    input("\nEnter any key to continue:\n")
#showExpenses
def showExpenses(users):
    print()
    total_deductible_amount=0
    total_other_office=0
    total_veh_exp=0
    for user in users:
        cursor.execute("SELECT * FROM user_deductable_expenses WHERE user_id = %s", (user,))
        result = cursor.fetchone()
        if result:
            name = result[1]
            vehicle_expenses=result[2] if result[2] is not None else 0
            other_office=result[3] if result[3] is not None else 0
            deductible_amount=result[4] if result[4] is not None else 0
            print(f"User: {name}, Vehicle Expenses: ${vehicle_expenses:.2f}")
            print(f"Other Work Expenses: ${other_office:.2f}")
            print(f"Self-Employed Deductible Amount: ${deductible_amount:.2f}")
            total_veh_exp += vehicle_expenses
            total_other_office += other_office
            total_deductible_amount += deductible_amount
        else:
           print(f"No income summary found for user ID {user}.")
    if len(users) > 1:
        print("\n--- Combined Totals ---")
        print(f"Total Vehicle Expenses: ${total_veh_exp:.2f}")
        print(f"Total Other Work Expenses: ${total_other_office:.2f}")
        print(f"Total Self-Employed Deductible Amount: ${total_deductible_amount:.2f}")

#show deduction comparison for vehicle use
def standard_actual(users):
    total_standard=0
    total_actual=0
    for user in users:
        cursor.execute("SELECT * from standard_vs_actual WHERE user_id = %s", (user,))
        result = cursor.fetchone()
        if result:
            name = result[1]
            actual = result[2] if result[2] is not None else 0
            standard = result[3] if result[3] is not None else 0
            print(f"User: {name}, Expenses(Actual): ${actual:.2f}, Standard-Deduction: ${standard:.2f}")
            total_actual+=actual
            total_standard+=standard
        else:
            print('No data exists for user')
    if len(users)>1:
        print("\n--- Combined Totals ---")
        print(f"Total Actual Deduction: ${total_actual:.2f}")
        print(f"Total Standard Deduction: ${total_standard:.2f}")
    input('\nEnter any key to continue\n')
#ELIGIBLE?
def showMedicaid(users):
    print()
    for user in users:
        cursor.execute("select concat(u.first_name, ' ', u.last_name) as Household, CASE WHEN m.`Limit` IS NULL THEN 'No sample threshold' WHEN m.Monthly <= m.`Limit` THEN 'At or below sample threshold' ELSE 'Above sample threshold' END AS Demo_Result " \
        "from medicaid m right join users u on m.user_id=u.user_id WHERE m.user_id = %s", (user,))
        result = cursor.fetchone()
        if result:
            household, eligible = result
            print(f"--- Medicaid Threshold Demo (not an eligibility determination) ---")
            print(f"Primary User: {household}")
            print(f"Demo result: {eligible}\n")
        else:
            print(f"No Medicaid data found for user ID {user}.")
    input("\nEnter any key to continue:\n")
#program
print("\nPlease select an option:")
while True:
    choice=input("\n0-Display Users\n1-Select User(s)\nQ=Quit\n")
    if choice=='0':
        seeUsers()
    elif choice=='1':
        users=[]

        joint=input("Do you want joint (2) or single user (1) results?:\n")

        if joint =='2':
            try:
                user1=int(input("Please enter first user ID:\n"))
                users.append(user1)
                user2=int(input('Please enter second user ID:\n'))
                users.append(user2)
            except ValueError:
                errorMsg()
        elif joint=='1':
            try:
                user_id=int(input("Please enter user ID:\n"))
                users.append(user_id)
            except ValueError:
                errorMsg()
        else:
            errorMsg()
        seeChosenUsers(users)
        results=True
        while results==True:
            resultChoice=input("Please select an option:\n\n0-Income Summary\n1-Expenses Summary\n2-Standard vs Actual Deduction\n3-Medicaid Threshold Demo (not an eligibility determination)\nQ-Go back\n")
            if resultChoice=='0':
                showIncome(users)
            elif resultChoice=='1':
                showExpenses(users)
            elif resultChoice=='2':
                standard_actual(users)
            elif resultChoice=='3':
                showMedicaid(users)
            elif resultChoice.lower()=='q':
                break
            else:
                errorMsg()
    elif choice.lower()=='q':
        break
    else:
        errorMsg()
print('GoodBye!')

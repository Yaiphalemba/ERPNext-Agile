# Copyright (c) 2025, Yanky and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.desk.form.assign_to import add, clear, remove

class TestCase(Document):
    def after_insert(self):
        # Handle assignment for new test cases
        self.handle_assignment_for_new_test_cases()
        
    # def autoname(self):
    #     """Auto-generate test case ID"""
    #     if not self.test_case_id:
    #         # Get the last test case number
    #         last_case = frappe.db.sql("""
    #             SELECT test_case_id 
    #             FROM `tabTest Case` 
    #             WHERE test_case_id LIKE 'TC-%'
    #             ORDER BY creation DESC 
    #             LIMIT 1
    #         """)
            
    #         if last_case:
    #             last_num = int(last_case[0][0].split('-')[1])
    #             new_num = last_num + 1
    #         else:
    #             new_num = 1
            
    #         self.test_case_id = f"TC-{new_num:05d}"
    #         self.name = self.test_case_id
            
    def validate(self):
        """Validate test case"""
        if self.test_steps:
            for idx, step in enumerate(self.test_steps, 1):
                step.step_number = idx
        
        # Validate linked items
        self.validate_linked_items()
        
    def on_update(self):
        # Track assignee changes
        if self.has_value_changed("assigned_to_users"):
            self.track_assignee_changes()
        self.create_linking_in_tasks()
        self.remove_unlinked_tasks()
    
    def validate_linked_items(self):
        """Validate linked_items and enforce Bug-only rules on bugs"""
        for link in (self.linked_items or []):
            if not frappe.db.exists(link.link_doctype, link.link_name):
                frappe.throw(_("Invalid link: {0} - {1}").format(link.link_doctype, link.link_name))

        for bug in (self.bugs or []):
            # Always enforce defaults server-side
            bug.link_doctype = "Task"
            bug.type = "Bug"

            if not bug.link_name:
                continue

            task_issue_type = frappe.db.get_value("Task", bug.link_name, "issue_type")
            if task_issue_type is None:
                frappe.throw(_("Row #{0} in Bugs: Task {1} does not exist.").format(bug.idx, bug.link_name))

            if task_issue_type != "Bug":
                frappe.throw(
                    _("Row #{0} in Bugs: Task {1} has type '{2}'. Only Tasks of type 'Bug' can be linked here.").format(
                        bug.idx, bug.link_name, task_issue_type or "None"
                    )
                )
    
    @frappe.whitelist()
    def get_execution_count(self):
        """Get total number of executions for this test case"""
        return frappe.db.count("Test Execution", {"test_case": self.name})
    
    @frappe.whitelist()
    def get_last_execution_status(self):
        """Get the status of the last execution"""
        last_execution = frappe.db.get_value(
            "Test Execution",
            {"test_case": self.name},
            ["status", "execution_date"],
            order_by="execution_date DESC"
        )
        return last_execution if last_execution else ("Not Run", None)
    
    @frappe.whitelist()
    def get_pass_rate(self):
        """Calculate pass rate for this test case"""
        executions = frappe.get_all(
            "Test Execution",
            filters={"test_case": self.name},
            fields=["status"]
        )
        
        if not executions:
            return 0
        
        passed = len([e for e in executions if e.status == "Pass"])
        total = len(executions)
        
        return (passed / total * 100) if total > 0 else 0
    
    @frappe.whitelist()
    def clone_test_case(self):
        """Create a copy of this test case"""
        new_case = frappe.copy_doc(self)
        new_case.title = f"{self.title} (Copy)"
        new_case.status = "Draft"
        new_case.insert()
        return new_case.name
    
    def track_assignee_changes(self):
        """Track changes to assignees"""
        old_doc = self.get_doc_before_save()
        if not old_doc:
            return
        
        # Look at these beauties. No unnecessary lists in memory!
        old_assignees = {d.user for d in old_doc.get("assigned_to_users", [])}
        new_assignees = {d.user for d in self.get("assigned_to_users", [])}
        
        added = new_assignees - old_assignees
        removed = old_assignees - new_assignees
        
        if added:
            add({
                "assign_to": list(added),
                "doctype": "Test Case",
                "name": self.name,
                "description": self.title
            })
            
        if removed:
            # THE FIX: Loop through the exact users removed and unassign them individually
            # No more carpet-bombing the entire assignee list.
            for user in removed:
                remove("Test Case", self.name, user)
            
    def handle_assignment_for_new_test_cases(self):
        """Assign new test cases to users in assigned_to_users field"""
        new_assignees = set([d.user for d in self.get("assigned_to_users", [])])
        if new_assignees:
            user_id = list(new_assignees)
            add({
                    "assign_to": user_id,
                    "doctype": "Test Case",
                    "name": self.name,
                    "description": self.title
                })
                
    def create_linking_in_tasks(self):
        """Create links in Task's 'custom_test_cases' child table for both linked_items and bugs"""
        all_links = (self.linked_items or []) + (self.bugs or [])
        linked_task_names = {link.link_name for link in all_links if link.link_doctype == "Task" and link.link_name}

        for task_name in linked_task_names:
            task_doc = frappe.get_doc("Task", task_name)

            # Check if the Test Case is already linked using a list comprehension
            existing = [
                item for item in task_doc.get("custom_test_cases", [])
                if item.test_case == self.name
            ]
            if existing:
                continue
            # Append to the child table through the parent object
            task_doc.append("custom_test_cases", {
                "test_case": self.name
            })
            # Save the parent; this handles the child table insertion, 
            # triggers parent hooks, and updates the timestamp correctly.
            task_doc.flags.sync_in_progress = True
            task_doc.save(ignore_permissions=True)
                
    def remove_unlinked_tasks(self):
        """Remove this Test Case from Tasks that were unlinked from both linked_items and bugs"""
        # Prevent infinite recursion loop between documents
        if self.is_new() or self.flags.sync_in_progress:
            return

        old_doc = self.get_doc_before_save()
        if not old_doc:
            return

        # Find which tasks were present before the save, but are missing now
        old_all = (old_doc.linked_items or []) + (old_doc.bugs or [])
        current_all = (self.linked_items or []) + (self.bugs or [])

        old_tasks = {link.link_name for link in old_all if link.link_doctype == "Task" and link.link_name}
        current_tasks = {link.link_name for link in current_all if link.link_doctype == "Task" and link.link_name}

        removed_tasks = old_tasks - current_tasks

        for task_name in removed_tasks:
            if not frappe.db.exists("Task", task_name):
                continue

            task_doc = frappe.get_doc("Task", task_name)
            initial_count = len(task_doc.custom_test_cases)

            # Filter out this test case from the Task's child table
            task_doc.custom_test_cases = [
                row for row in task_doc.custom_test_cases
                if row.test_case != self.name
            ]

            # Save only if something was actually removed
            if len(task_doc.custom_test_cases) < initial_count:
                # Set the flag to prevent the Task from triggering another sync back
                task_doc.flags.sync_in_progress = True
                task_doc.save(ignore_permissions=True)
                
@frappe.whitelist()
@frappe.validate_and_sanitize_search_inputs
def test_case_query(doctype, txt, searchfield, start, page_len, filters):
    conditions = []
    values = {
        "txt": f"%{txt}%",
        "start": start,
        "page_len": page_len,
    }

    if isinstance(filters, dict):
        for key, val in filters.items():
            if isinstance(val, (list, tuple)) and len(val) == 2:
                op, v = val
                conditions.append(f"`{key}` {op} %({key})s")
                values[key] = v
            else:
                conditions.append(f"`{key}` = %({key})s")
                values[key] = val

    where_clause = f"AND {' AND '.join(conditions)}" if conditions else ""

    return frappe.db.sql(
        f"""
        SELECT name, title, project, status
        FROM `tabTest Case`
        WHERE (name LIKE %(txt)s OR title LIKE %(txt)s)
        {where_clause}
        ORDER BY
            IF(LOCATE(%(txt)s, name), LOCATE(%(txt)s, name), 99999),
            modified DESC
        LIMIT %(page_len)s OFFSET %(start)s
        """,
        values,
    )
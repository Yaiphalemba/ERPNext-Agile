// erpnext_agile/public/js/task_agile.js
frappe.ui.form.on('Task', {
    onload: function(frm) {
        frm.get_field('custom_task_sprint_history').grid.cannot_add_rows = true;
    },
    before_save: function(frm) {
        if (frm.doc.is_agile && frappe.session.user != "Administrator") {
            if (['Completed', 'Cancelled'].includes(frm.doc.status)) {
                // Perform any necessary actions for completed or cancelled tasks
                frappe.throw(__('Cannot save task in "{0}" status.', [frm.doc.status]));
            }
        }

        if (frm.is_new()) return;

        // Compare current form values against the baseline captured on refresh
        let dates_changed = (frm.initial_start_date !== frm.doc.exp_start_date) || 
                            (frm.initial_end_date !== frm.doc.exp_end_date);

        if (dates_changed && !frm.timeline_reason_collected) {
            
            frappe.validated = false; // Halt the standard save process

            let d = new frappe.ui.Dialog({
                title: 'Reason for Timeline Change',
                fields: [
                    {
                        label: 'Reason',
                        fieldname: 'reason',
                        fieldtype: 'Select',
                        reqd: 1,
                        options: [
                            "",
                            "Unplanned Production Escalation",
                            "Deprioritized by Client/Product Owner",
                            "Requirement Changed Mid-Sprint",
                            "Resource Unavailable (Leave, Illness, Reallocation)",
                            "Environment Outage (Server, Network, CI/CD Down)",
                            "Estimation Issue",
                            "Bugs found late in Sprint",
                            "Bugs found in large number",
                            "Code Drop delayed",
                            "Waiting for Client / BA Clarifications",
                            "Waiting for Client Sign-Off / UAT Approval",
                            "Waiting for Internal BA / Lead Sign-Off",
                            "Waiting for QA Sign-Off / Testing Completion",
                            "Waiting for Dependent Module / Precursor Task",
                            "Blocked on Code Review / PR Merge",
                            "Data/Migration Issue",
                            "API Integration Issue",
                            "Access / Permissions / Credentials Pending",
                            "Knowledge / Skill Gap (R&D or Senior Pairing Needed)",
                            "Technical Debt/Refactoring",
                            "Critical Security Vulnerability Identified",
                            // "Other (Specify in Remarks)"
                        ]
                    },
                    // {
                    //     label: 'Remarks',
                    //     fieldname: 'remarks',
                    //     fieldtype: 'Small Text',
                    //     depends_on: 'eval:doc.reason == "Other (Specify in Remarks)"',
                    //     mandatory_depends_on: 'eval:doc.reason == "Other (Specify in Remarks)"'
                    // }
                ],
                primary_action_label: 'Submit & Save',
                primary_action: function(values) {
                    frm.add_child("custom_timeline_change", {
                        changed_by: frappe.session.user,
                        changed_on: frappe.datetime.now_datetime(),
                        change_synopsis: `Start Date: ${frappe.datetime.str_to_user(frm.initial_start_date)} → ${frappe.datetime.str_to_user(frm.doc.exp_start_date)}, \nEnd Date: ${frappe.datetime.str_to_user(frm.initial_end_date)} → ${frappe.datetime.str_to_user(frm.doc.exp_end_date)}`,
                        // explanation: `${values.reason} \n${values.remarks || ''}`,
                        explanation: values.reason,
                    });
                    frm.refresh_field("custom_timeline_change");

                    let comment = `<b>🗓️ Timeline Updated</b><br><b>Reason:</b> ${values.reason}`;
                    if (values.remarks) {
                        comment += `<br><b>Remarks:</b> ${values.remarks}`;
                    }

                    frappe.call({
                        method: "frappe.desk.form.utils.add_comment",
                        args: {
                            reference_doctype: "Task",
                            reference_name: frm.doc.name,
                            content: comment,
                            comment_email: frappe.session.user,
                            comment_by: frappe.session.user
                        },
                        callback: function(r) {
                            frm.timeline_reason_collected = true; 
                            d.hide();
                            frm.save(); // Re-trigger the save process
                        }
                    });
                }
            });
            d.show();
        }
    },

    after_save: function(frm) {
        // Reset the variables so consecutive saves on the same page don't break
        frm.timeline_reason_collected = false;
        frm.initial_start_date = frm.doc.exp_start_date;
        frm.initial_end_date = frm.doc.exp_end_date;
    },
    refresh: function(frm) {
        if (frm.doc.is_agile) {
            toggle_exp_end_date(frm);
            hide_sidebar_assignment(frm);
            parent_issue_query(frm);
            sprint_query(frm);
            assignee_users_query(frm);
            set_custom_components_and_labels_query(frm);
            set_version_query(frm);
            // Add Version Control buttons
            // frm.add_custom_button(__('Version History'), function() {
            //     show_version_history(frm);
            // }, __('Version Control'));
            
            // frm.add_custom_button(__('Create Version'), function() {
            //     create_version_snapshot(frm);
            // }, __('Version Control'));
            
            // frm.add_custom_button(__('Restore Version'), function() {
            //     show_restore_dialog(frm);
            // }, __('Version Control'));
            
            if (frm.doc.issue_status) {
                // Add workflow transition buttons
                add_workflow_transition_buttons(frm);
            }
            
            // Add custom buttons for agile features
            add_agile_buttons(frm);
            
            // Show agile fields
            show_agile_fields(frm);
            
            // Add custom indicators
            add_agile_indicators(frm);

            if (!frm.is_new()) {
                frm.initial_start_date = frm.doc.exp_start_date;
                frm.initial_end_date = frm.doc.exp_end_date;
            }
        }
        
        // Show agile status indicator if available
        if (frm.doc.issue_status && (!frm.doc.custom_timer_status || frm.doc.custom_timer_status === 0)) {
            frm.page.set_indicator(frm.doc.issue_status,
                get_agile_status_color(frm.doc.issue_status)
            );
        }
        
        // Show timer indicator if timer is running
        if (frm.doc.custom_timer_status === 1) {
            show_timer_indicator(frm);
        }
    },
    
    // Frappe's native cleanup event - no custom bindings needed
    on_unload: function(frm) {
        if (frm._timer_interval) {
            clearInterval(frm._timer_interval);
            frm._timer_interval = null;
        }
    },

    is_agile: function(frm) {
        if (frm.doc.is_agile) {
            show_agile_fields(frm);
        } else {
            hide_agile_fields(frm);
        }
    },

    issue_status: function(frm) {
        // Filter status dropdown based on workflow
        if (frm.doc.is_agile && frm.doc.project && !frm.is_new()) {
            filter_status_dropdown(frm);
        }
    },
    
    project: function(frm) {
        if (frm.doc.project && frm.doc.is_agile) {
            // Load project-specific agile configuration
            toggle_exp_end_date(frm);
            load_project_agile_config(frm);
            filter_status_dropdown(frm);
            parent_issue_query(frm);
            sprint_query(frm);
            assignee_users_query(frm);
            set_custom_components_and_labels_query(frm);
            set_version_query(frm);
        }
    },
    
    assigned_to_users: function(frm) {
        assignee_users_query(frm);
    }
});

function toggle_exp_end_date(frm) {
    if (frm.doc.custom_mandatory_timeline && frm.doc.custom_mandatory_timeline === 1) {
        frm.set_df_property('exp_start_date', 'reqd', 1);
        frm.set_df_property('exp_end_date', 'reqd', 1);
        if (!frm.is_new()) {
            if (frappe.user.has_role('Project Manager') || !frm.doc.exp_end_date || !frm.doc.exp_start_date) {
                frm.set_df_property('exp_end_date', 'read_only', 0);
                frm.set_df_property('exp_start_date', 'read_only', 0);
            } else {
                frm.set_df_property('exp_end_date', 'read_only', 1);
                frm.set_df_property('exp_start_date', 'read_only', 1);
            }
        } else {
            frm.set_df_property('exp_end_date', 'read_only', 0);
            frm.set_df_property('exp_start_date', 'read_only', 0);
        }
    }
}

function hide_sidebar_assignment(frm) {
    // Implementation for hiding sidebar assignment
    if (frappe.session.user != "Administrator") {
        if (frappe.user.has_role('System Manager') != 1) {
            $(".form-assignments").hide();
        }
    }
}

function assignee_users_query(frm){
    if(!frm.doc.project) 
        return
    frappe.call({
        method:"erpnext_agile.overrides.task.get_project_users",
        args:{
            project: frm.doc.project,
        },
        callback(r) {
            if(r.message && r.message.length > 0){
                
                frm.set_query("user", "assigned_to_users", function(){
                    return{
                        filters:{
                            name:["in", r.message || []],
                        }
                    }
                })
                frm.refresh_field("assigned_to_users");
            }
        }
    })
}

function parent_issue_query(frm){
    frm.set_query("parent_issue", function(){
        if(frm.doc.project){
            return{
                filters:{
                    project: frm.doc.project,
                    is_group: 1
                }
            }
        }
        else {
            return{
                filters:{
                    is_group:1
                }
            }
        }
    })
}

function sprint_query(frm){
    frm.set_query("current_sprint", function(){
        if(frm.doc.project){
            return{
                filters:{
                    project: frm.doc.project,
                    sprint_state: ['in', ['Future', 'Active']]
                }
            }
        }
        else {
            return{
                filters:{
                    sprint_state: ['in', ['Future', 'Active']]
                }
            }
        }
    })
}


function set_custom_components_and_labels_query(frm) {
    frm.set_query('custom_components', function() {
        
        if (frm.doc.project) {
            return {
                filters: {
                    project: frm.doc.project
                }
            };
        } else {
            frappe.msgprint('Please select a Project first!');
            return {
                filters: {
                    name: ['=', '']
                }
            };
        }
    });
    frm.set_query('custom_labels', function() {
        
        if (frm.doc.project) {
            return {
                filters: {
                    project: frm.doc.project
                }
            };
        } else {
            frappe.msgprint('Please select a Project first!');
            return {
                filters: {
                    name: ['=', '']
                }
            };
        }
    });
}

function set_version_query(frm) {
    frm.set_query('custom_affect_version', function() {
        
        if (frm.doc.project) {
            return {
                filters: {
                    project: frm.doc.project,
                    status: ['!=', 'Archived']
                }
            };
        } else {
            frappe.msgprint('Please select a Project first!');
            return {
                filters: {
                    status: ['!=', 'Archived']
                }
            };
        }
    });
    frm.set_query('custom_fix_version', function() {
        
        if (frm.doc.project) {
            return {
                filters: {
                    project: frm.doc.project,
                    status: ['!=', 'Archived']
                }
            };
        } else {
            frappe.msgprint('Please select a Project first!');
            return {
                filters: {
                    status: ['!=', 'Archived']
                }
            };
        }
    });
}

// Helper to color-code agile statuses
function get_agile_status_color(status) {
    let colors = {
        "Open": "blue",
        "In Progress": "orange",
        "In Review": "orange",
        "QA Review": "orange",
        "Testing": "blue",
        "Resolved": "green",
        "Closed": "green",
        "Done": "green",
        "Reopened": "red",
        "Blocked": "grey",
        "To Do": "orange"
    };
    return colors[status] || "blue";
}

function add_agile_buttons(frm) {
    // View Activity button
    frm.add_custom_button(__('View Activity'), function() {
        show_activity_dialog(frm);
    });
    
    // Log Work
    frm.add_custom_button(__('Log Work'), function() {
        show_log_work_dialog(frm);
    }, __('Agile'));
    
    // Link to Sprint
    if (!frm.doc.current_sprint) {
        frm.add_custom_button(__('Add to Sprint'), function() {
            show_add_to_sprint_dialog(frm);
        }, __('Agile'));
    } else {
        frm.add_custom_button(__('Remove from Sprint'), function() {
            remove_from_sprint(frm);
        }, __('Agile'));
    }

    // GitHub Integration
    let github_enabled = 0;
    frappe.db.get_value('GitHub Settings', 'GitHub Settings', 'enabled', (r)=>{
        if(r && r.enabled == 1){
            github_enabled = 1;
        }
    
        if (github_enabled === 1 && frm.doc.github_repo) {
            if (frm.doc.github_repo) {
                if (frm.doc.github_issue_number) {
                    frm.add_custom_button(__('View on GitHub'), function() {
                        window.open(get_github_issue_url(frm), '_blank');
                    }, __('GitHub'));
                } else {
                    frm.add_custom_button(__('Sync to GitHub'), function() {
                        sync_to_github(frm);
                    }, __('GitHub'));
                }
            }
        }
    });
    
    // Time Tracking
    frm.add_custom_button(__('Start Timer'), function() {
        start_work_timer(frm);
    }, __('Time'));
}

function show_activity_dialog(frm) {
    let d = new frappe.ui.Dialog({
        title: __('Issue Activity - {0}', [frm.doc.issue_key || frm.doc.name]),
        size: 'large',
        fields: [
            {
                fieldname: 'activity_html',
                fieldtype: 'HTML'
            }
        ]
    });
    
    // Show loading
    d.fields_dict.activity_html.$wrapper.html(`
        <div class="text-center" style="padding: 40px;">
            <div class="spinner-border text-primary" role="status"></div>
            <p class="text-muted mt-3">Loading activity...</p>
        </div>
    `);
    
    d.show();
    
    // Load activity data
    frappe.call({
        method: 'frappe.client.get_list',
        args: {
            doctype: 'Agile Issue Activity',
            filters: {
                issue: frm.doc.name
            },
            fields: ['name', 'activity_type', 'user', 'timestamp', 'data', 'comment'],
            order_by: 'timestamp desc',
            limit: 100  // Increased from 50
        },
        callback: function(r) {
            if (r.message) {
                render_activity_timeline(d.fields_dict.activity_html.$wrapper, r.message);
            }
        }
    });
}

function render_activity_timeline(container, activities) {
    if (!activities || activities.length === 0) {
        container.html(`
            <div class="text-center text-muted" style="padding: 40px;">
                <i class="fa fa-inbox" style="font-size: 48px; opacity: 0.3;"></i>
                <p class="mt-3">No activity recorded yet</p>
            </div>
        `);
        return;
    }
    
    let html = '<div class="activity-timeline" style="max-height: 600px; overflow-y: auto; padding: 10px;">';
    
    activities.forEach((activity, index) => {
        let data = {};
        try {
            data = activity.data ? JSON.parse(activity.data) : {};
        } catch(e) {
            console.error('Failed to parse activity data:', e);
            data = {};
        }
        
        let icon = get_activity_icon(activity.activity_type);
        let description = get_activity_description(activity);
        let color = get_activity_color(activity.activity_type);
        let details = render_activity_details(activity.activity_type, data);
        
        html += `
            <div class="activity-item" style="
                display: flex;
                gap: 15px;
                padding: 15px 15px 15px 25px;
                border-left: 3px solid ${color};
                margin-left: 20px;
                position: relative;
                background: ${index % 2 === 0 ? '#fafbfc' : 'white'};
                border-radius: 0 4px 4px 0;
                ${index < activities.length - 1 ? 'margin-bottom: 15px;' : ''}
            ">
                <div style="
                    position: absolute;
                    left: -12px;
                    top: 15px;
                    width: 24px;
                    height: 24px;
                    border-radius: 50%;
                    background: ${color};
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    color: white;
                    font-size: 11px;
                    box-shadow: 0 2px 4px rgba(0,0,0,0.1);
                ">
                    ${icon}
                </div>
                
                <div style="flex: 1; margin-left: 15px;">
                    <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 5px;">
                        <div style="flex: 1;">
                            <strong style="color: #2c3e50;">${frappe.user_info(activity.user).fullname}</strong>
                            <span style="color: #7f8c8d;"> ${description}</span>
                        </div>
                        <small style="color: #95a5a6; white-space: nowrap; margin-left: 10px;">
                            ${frappe.datetime.prettyDate(activity.timestamp)}
                        </small>
                    </div>
                    ${activity.comment ? `
                        <div style="
                            margin-top: 8px;
                            padding: 10px;
                            background: white;
                            border-left: 3px solid #e0e0e0;
                            border-radius: 4px;
                            font-style: italic;
                            color: #555;
                        ">
                            "${frappe.utils.escape_html(activity.comment)}"
                        </div>
                    ` : ''}
                    ${details}
                </div>
            </div>
        `;
    });
    
    html += '</div>';
    container.html(html);
}

function get_activity_icon(activity_type) {
    const icons = {
        'created': '✓',
        'transitioned': '→',
        'status_changed': '→',
        'assigned': '👤',
        'unassigned': '✗',
        'commented': '💬',
        'work_logged': '⏱',
        'estimation_changed': '📊',
        'sprint_added': '🏃',
        'sprint_removed': '🏁',
        'github_synced': '🔗',
        'version_restored': '↺',
        'watcher_added': '👁',
        'watcher_removed': '👁',
        'attachment_added': '📎',
        'issue_type_changed': '🔄',
        'priority_changed': '⚡',
        'subject_changed': '✏️',
        'description_updated': '📝',
        'reviewer_changed': '👀',
        'story_points_changed': '🎯',
        'timeline_changed': '📅',
        'dependent_task_added': '🔗',
        'dependent_task_removed': '✂️',
        'test_case_added': '🧪',
        'test_case_removed': '🗑️',
        'component_added': '🧩',
        'component_removed': '➖',
        'label_added': '🏷️',
        'label_removed': '✂️',
        'parent_issue_changed': '🗂️'
    };
    return icons[activity_type] || '•';
}

function get_activity_color(activity_type) {
    const colors = {
        'created': '#28a745',
        'transitioned': '#007bff',
        'status_changed': '#007bff',
        'assigned': '#17a2b8',
        'unassigned': '#dc3545',
        'work_logged': '#6610f2',
        'estimation_changed': '#fd7e14',
        'sprint_added': '#20c997',
        'sprint_removed': '#ffc107',
        'github_synced': '#6c757d',
        'version_restored': '#e83e8c',
        'watcher_added': '#17a2b8',
        'watcher_removed': '#dc3545',
        'commented': '#6c757d',
        'issue_type_changed': '#17a2b8',
        'priority_changed': '#dc3545',
        'subject_changed': '#6c757d',
        'description_updated': '#6c757d',
        'reviewer_changed': '#17a2b8',
        'story_points_changed': '#fd7e14',
        'timeline_changed': '#ffc107',
        'dependent_task_added': '#007bff',
        'dependent_task_removed': '#dc3545',
        'test_case_added': '#28a745',
        'test_case_removed': '#dc3545',
        'component_added': '#20c997',
        'component_removed': '#ffc107',
        'label_added': '#007bff',
        'label_removed': '#dc3545',
        'parent_issue_changed': '#6f42c1' // Purple
    };
    return colors[activity_type] || '#6c757d';
}

function get_activity_description(activity) {
    let data = {};
    try {
        data = activity.data ? JSON.parse(activity.data) : {};
    } catch(e) {
        data = {};
    }
    
    const activity_type = activity.activity_type;
    const action_str = (activity.action || "").toLowerCase();
    
    // Status & Assignment
    if (activity_type === 'status_changed' && data.from_status && data.to_status) {
        return `changed status from <span class="badge" style="background: #e0e0e0;">${data.from_status}</span> to <span class="badge" style="background: #007bff; color: white;">${data.to_status}</span>`;
    }
    if (activity_type === 'issue_type_changed' && data.from_type && data.to_type) {
        return `changed issue type from <span class="badge" style="background: #e0e0e0;">${data.from_type}</span> to <span class="badge" style="background: #007bff; color: white;">${data.to_type}</span>`;
    }
    if (activity_type === 'assigned' && data.assignees) {
        let assignees = Array.isArray(data.assignees) ? data.assignees : [data.assignees];
        return `assigned to <strong>${assignees.join(', ')}</strong>`;
    }
    if (activity_type === 'unassigned' && data.unassigned) {
        let unassigned = Array.isArray(data.unassigned) ? data.unassigned : [data.unassigned];
        return `unassigned from <strong>${unassigned.join(', ')}</strong>`;
    }
    if (activity_type === 'reviewer_changed' && data.reviewer) {
        return `updated reviewer to <strong>${data.reviewer}</strong>`;
    }
    if (activity_type === 'watcher_added') {
        return `added watcher <strong>${data.watcher}</strong>`;
    }
    if (activity_type === 'watcher_removed') {
        return `removed watcher <strong>${data.unwatcher}</strong>`;
    }

    // Work & Metrics
    if (activity_type === 'work_logged' && data.time_spent) {
        return `logged <span class="badge" style="background: #6610f2; color: white;">${data.time_spent}</span> of work`;
    }
    if (activity_type === 'estimation_changed' && data.old_value && data.new_value) {
        return `updated estimate from <span class="badge" style="background: #e0e0e0;">${data.old_value}</span> to <span class="badge" style="background: #fd7e14; color: white;">${data.new_value}</span>`;
    }
    if (activity_type === 'story_points_changed' && data.old_value && data.new_value) {
        return `updated story points from <span class="badge" style="background: #e0e0e0;">${data.old_value}</span> to <span class="badge" style="background: #fd7e14; color: white;">${data.new_value}</span>`;
    }
    
    // Priorities & Sprints
    if (activity_type === 'priority_changed' && data.old_value && data.new_value) {
        return `changed priority from <span class="badge" style="background: #e0e0e0;">${data.old_value}</span> to <span class="badge" style="background: #dc3545; color: white;">${data.new_value}</span>`;
    }
    if (activity_type === 'sprint_added' && data.sprint) {
        return `added to sprint <span class="badge" style="background: #20c997; color: white;">${data.sprint}</span>`;
    }
    if (activity_type === 'sprint_removed' && data.sprint) {
        return `removed from sprint <span class="badge" style="background: #ffc107;">${data.sprint}</span>`;
    }

    // Parent Issue Logic (Set, Removed, Changed)
    if (activity_type === 'parent_issue_changed') {
        if (data.old_parent_issue && data.new_parent_issue) {
            return `changed parent issue from <span class="badge" style="background: #e0e0e0; color: #333;">${frappe.utils.escape_html(data.old_parent_issue)}</span> to <span class="badge" style="background: #007bff; color: white;">${frappe.utils.escape_html(data.new_parent_issue)}</span>`;
        }
        if (data.old_parent_issue || (data.parent_issue && action_str.includes("removed"))) {
            let val = data.old_parent_issue || data.parent_issue;
            return `removed parent issue <del style="color: #dc3545;"><strong>${frappe.utils.escape_html(val)}</strong></del>`;
        }
        if (data.new_parent_issue || data.parent_issue) {
            let val = data.new_parent_issue || data.parent_issue;
            return `set parent issue to <span class="badge" style="background: #007bff; color: white;">${frappe.utils.escape_html(val)}</span>`;
        }
    }

    if (activity_type === 'priority_changed') {
        if (data.old_priority && data.new_priority) {
            return `changed priority from <span class="badge" style="background: #e0e0e0; color: #333;">${frappe.utils.escape_html(data.old_priority)}</span> to <span class="badge" style="background: #007bff; color: white;">${frappe.utils.escape_html(data.new_priority)}</span>`;
        }
        if (data.old_priority || (data.priority && action_str.includes("removed"))) {
            let val = data.old_priority || data.priority;
            return `removed priority <del style="color: #dc3545;"><strong>${frappe.utils.escape_html(val)}</strong></del>`;
        }
        if (data.new_priority || data.priority) {
            let val = data.new_priority || data.priority;
            return `set priority to <span class="badge" style="background: #007bff; color: white;">${frappe.utils.escape_html(val)}</span>`;
        }
    }

    if (activity_type === 'timeline_changed' && data.reason) {
        return `updated the timeline. <strong>Reason:</strong> ${data.reason}`;
    }

    if (activity_type === 'description_updated') {
        return `updated the description from <del style="color: #dc3545;"><strong>${strip_html(data.old_description) || "N/A"}</strong></del> to <span class="badge" style="background: #007bff; color: white;">${strip_html(data.new_description) || "N/A"}</span>`;
    }

    if (activity_type === 'subject_changed') {
        return `updated the subject from <del style="color: #dc3545;"><strong>${strip_html(data.old_subject) || "N/A"}</strong></del> to <span class="badge" style="background: #007bff; color: white;">${strip_html(data.new_subject) || "N/A"}</span>`;
    }

    // Generic Fallbacks
    const descriptions = {
        'created': 'created this issue',
        'commented': 'added a comment',
        'github_synced': 'synced with GitHub',
        'version_restored': `restored to version ${data.version_number || '?'}`,
        'attachment_added': 'added an attachment',
        'issue_type_changed': 'changed the issue type',
        'priority_changed': 'updated the priority',
        'subject_changed': 'updated the subject',
        'description_updated': 'updated the description',
        'reviewer_changed': 'updated the reviewer',
        'story_points_changed': 'updated the story points',
        'timeline_changed': 'updated the task timeline dates',
        'dependent_task_added': 'added a dependency',
        'dependent_task_removed': 'removed a dependency',
        'test_case_added': 'added a test case',
        'test_case_removed': 'removed a test case',
        'component_added': 'added a component',
        'component_removed': 'removed a component',
        'label_added': 'added a label',
        'label_removed': 'removed a label',
        'parent_issue_changed': 'updated the parent issue'
    };
    
    return descriptions[activity_type] || activity_type.replace(/_/g, ' ');
}

function render_activity_details(activity_type, data) {
    let html = '';
    
    // Work Logs
    if (activity_type === 'work_logged' && data.description) {
        html += `
            <div style="margin-top: 8px; padding: 10px; background: #f8f9fa; border-radius: 4px; font-size: 0.9em; border-left: 3px solid #6610f2;">
                <strong>Work Description:</strong><br>
                ${frappe.utils.escape_html(data.description)}
            </div>
        `;
    }
    
    // Sprint Transitions
    if (activity_type === 'sprint_added' || activity_type === 'sprint_removed') {
        if (data.from_sprint && data.to_sprint) {
            html += `
                <div style="margin-top: 8px; padding: 8px; background: #fff3cd; border-radius: 4px; font-size: 0.85em;">
                    <i class="fa fa-arrow-right"></i> 
                    Moved from <strong>${frappe.utils.escape_html(data.from_sprint)}</strong> to <strong>${frappe.utils.escape_html(data.to_sprint)}</strong>
                </div>
            `;
        }
    }

    // Timeline Changes (Reason & Remarks)
    if (activity_type === 'timeline_changed' && (data.field || data.old_value || data.new_value)) {
        html += `<div style="margin-top: 8px; padding: 10px; background: #fff8e1; border-radius: 4px; font-size: 0.9em; border-left: 3px solid #ffc107;">`;
        if (data.field) {
            html += `<strong>Field:</strong>${frappe.utils.escape_html(data.field)}<br>`;
        }
        if (data.old_value) {
            html += `<strong>Old Value:</strong><br>${frappe.utils.escape_html(data.old_value)}<br>`;
        }
        if (data.new_value) {
            html += `<strong>New Value:</strong><br>${frappe.utils.escape_html(data.new_value)}`;
        }
        // if (data.reason) {
        //     html += `<strong>Reason for Timeline Change:</strong><br>${frappe.utils.escape_html(data.reason)}`;
        // }
        // if (data.remarks) {
        //     let topMargin = data.reason ? 'margin-top: 8px; padding-top: 8px; border-top: 1px dashed #ffe082;' : '';
        //     html += `<div style="${topMargin}"><strong>Remarks:</strong><br>${frappe.utils.escape_html(data.remarks)}</div>`;
        // }
        html += `</div>`;
    }

    // Tags/Badges for Components, Labels, Dependencies, and Test Cases
    const addition_types = ['component_added', 'label_added', 'dependent_task_added', 'test_case_added'];
    const removal_types = ['component_removed', 'label_removed', 'dependent_task_removed', 'test_case_removed'];

    if (addition_types.includes(activity_type) || removal_types.includes(activity_type)) {
        let item_name = data.label || data.component || data.task || data.dependent_task || data.dependency || data.test_case || data.item || data.value;
        if (item_name) {
            let is_added = addition_types.includes(activity_type);
            let icon = is_added ? '<i class="fa fa-plus" style="color: #28a745;"></i>' : '<i class="fa fa-minus" style="color: #dc3545;"></i>';
            let item_display = is_added ? `<strong>${frappe.utils.escape_html(item_name)}</strong>` : `<del style="color: #6c757d;"><strong>${frappe.utils.escape_html(item_name)}</strong></del>`;
            let bg_color = is_added ? '#e8f5e9' : '#ffebee';
            let border_color = is_added ? '#c8e6c9' : '#ffcdd2';
            
            html += `
                <div style="margin-top: 8px; padding: 4px 10px; background: ${bg_color}; border: 1px solid ${border_color}; border-radius: 12px; font-size: 0.85em; display: inline-block;">
                    ${icon} <span style="margin-left: 6px;">${item_display}</span>
                </div>
            `;
        }
    }
    
    // Stop types that already format their data into the main description string from rendering generic code blocks
    const exclude_from_generic_values = [
        'estimation_changed', 
        'priority_changed', 
        'story_points_changed',
        'parent_issue_changed'
    ];

    // Standard field changes (Old vs New)
    if (data.old_value && data.new_value && !exclude_from_generic_values.includes(activity_type)) {
        html += `
            <div style="margin-top: 8px; padding: 8px; background: #e7f3ff; border-radius: 4px; font-size: 0.85em; display: flex; gap: 10px;">
                <div style="flex: 1; overflow-wrap: anywhere;">
                    <div style="color: #666; font-size: 0.9em;">Old:</div>
                    <code style="white-space: pre-wrap;">${frappe.utils.escape_html(data.old_value)}</code>
                </div>
                <div style="display: flex; align-items: center; color: #999;">
                    <i class="fa fa-arrow-right"></i>
                </div>
                <div style="flex: 1; overflow-wrap: anywhere;">
                    <div style="color: #666; font-size: 0.9em;">New:</div>
                    <code style="white-space: pre-wrap;">${frappe.utils.escape_html(data.new_value)}</code>
                </div>
            </div>
        `;
    }
    
    return html;
}

function show_log_work_dialog(frm) {
    let d = new frappe.ui.Dialog({
        title: __('Log Work'),
        fields: [
            {
                label: __('Time Spent'),
                fieldname: 'time_spent',
                fieldtype: 'Data',
                reqd: 1,
                description: 'e.g., "2h 30m", "1.5h", or "90m"'
            },
            {
                label: __('Work Description'),
                fieldname: 'work_description',
                fieldtype: 'Small Text',
                reqd: 1
            },
            {
                label: __('Work Date'),
                fieldname: 'work_date',
                fieldtype: 'Date',
                default: frappe.datetime.get_today()
            }
        ],
        primary_action_label: __('Log Work'),
        primary_action: function(values) {
            frappe.call({
                method: 'erpnext_agile.api.log_work',
                args: {
                    task_name: frm.doc.name,
                    time_spent: values.time_spent,
                    work_description: values.work_description,
                    work_date: values.work_date
                },
                callback: function(r) {
                    if (r.message && r.message.success) {
                        frappe.show_alert({
                            message: __('Work logged: {0}', [r.message.time_logged]),
                            indicator: 'green'
                        });
                        frm.reload_doc();
                    }
                }
            });
            d.hide();
        }
    });
    d.show();
}

function show_transition_dialog(frm) {
    // Get available transitions
    frappe.call({
        method: 'erpnext_agile.utils.get_available_transitions_api',
        args: {
            task_name: frm.doc.name,
            from_status: frm.doc.issue_status
        },
        callback: function(r) {
            if (r.message && r.message.length > 0) {
                let transitions = r.message;
                let d = new frappe.ui.Dialog({
                    title: __('Transition Issue'),
                    fields: [
                        {
                            label: __('To Status'),
                            fieldname: 'to_status',
                            fieldtype: 'Select',
                            options: transitions.map(t => t.to_status).join('\n'),
                            reqd: 1
                        },
                        {
                            label: __('Comment'),
                            fieldname: 'comment',
                            fieldtype: 'Small Text'
                        }
                    ],
                    primary_action_label: __('Transition'),
                    primary_action: function(values) {
                        frappe.call({
                            method: 'erpnext_agile.api.transition_issue',
                            args: {
                                task_name: frm.doc.name,
                                from_status: frm.doc.issue_status,
                                to_status: values.to_status,
                                comment: values.comment
                            },
                            callback: function(r) {
                                if (r.message) {
                                    frappe.show_alert({
                                        message: __('Issue transitioned successfully'),
                                        indicator: 'green'
                                    });
                                    frm.reload_doc();
                                }
                            }
                        });
                        d.hide();
                    }
                });
                d.show();
            } else {
                frappe.msgprint(__('No valid transitions available from current status'));
            }
        }
    });
}

function show_add_to_sprint_dialog(frm) {
    frappe.call({
        method: 'frappe.client.get_list',
        args: {
            doctype: 'Agile Sprint',
            filters: {
                project: frm.doc.project,
                sprint_state: ['in', ['Future', 'Active']]
            },
            fields: ['name', 'sprint_name', 'sprint_state', 'start_date', 'end_date']
        },
        callback: function(r) {
            if (r.message && r.message.length > 0) {
                let sprints = r.message;
                let options = sprints.map(s => 
                    `${s.name} - ${s.sprint_name} (${s.sprint_state})`
                ).join('\n');
                
                let d = new frappe.ui.Dialog({
                    title: __('Add to Sprint'),
                    fields: [
                        {
                            label: __('Sprint'),
                            fieldname: 'sprint',
                            fieldtype: 'Select',
                            options: options,
                            reqd: 1
                        }
                    ],
                    primary_action_label: __('Add'),
                    primary_action: function(values) {
                        let sprint_name = values.sprint.split(' - ')[0];
                        frappe.call({
                            method: 'erpnext_agile.api.add_issues_to_sprint',
                            args: {
                                sprint_name: sprint_name,
                                issue_keys: [frm.doc.issue_key]
                            },
                            callback: function(r) {
                                if (r.message && r.message.added > 0) {
                                    frappe.show_alert({
                                        message: __('Added to sprint'),
                                        indicator: 'green'
                                    });
                                    frm.reload_doc();
                                }
                            }
                        });
                        d.hide();
                    }
                });
                d.show();
            } else {
                frappe.msgprint(__('No active or future sprints available. Create a sprint first.'));
            }
        }
    });
}

function remove_from_sprint(frm) {
    frappe.confirm(
        __('Remove this issue from sprint {0}?', [frm.doc.current_sprint]),
        function() {
            frappe.call({
                method: 'erpnext_agile.api.remove_issues_from_sprint',
                args: {
                    sprint_name: frm.doc.current_sprint,
                    issue_keys: [frm.doc.issue_key]
                },
                callback: function(r) {
                    if (r.message && r.message.removed > 0) {
                        frappe.show_alert({
                            message: __('Removed from sprint'),
                            indicator: 'green'
                        });
                        frm.reload_doc();
                    }
                }
            });
        }
    );
}

function start_work_timer(frm) {
    if (["open", "completed", "cancelled", "template"].includes(frm.doc.status.toLowerCase())) {
        frappe.throw(
            __('Cannot start timer when issue is in "{0}" status.', [frm.doc.status])
        );
    }

    // First check if timer is already running
    frappe.call({
        method: 'erpnext_agile.api.get_active_timer',
        args: {
            task_name: frm.doc.name
        },
        callback: function(r) {
            if (r.message) {
                // Timer already running
                frappe.msgprint({
                    title: __('Timer Already Running'),
                    message: __('You already have a timer running for this task. Elapsed time: {0}', 
                        [r.message.elapsed_time]),
                    indicator: 'orange'
                });
                return;
            }
            
            // No timer running, start new one
            frappe.call({
                method: 'erpnext_agile.api.start_timer',
                args: {
                    task_name: frm.doc.name
                },
                callback: function(r) {
                    if (r.message && r.message.success) {
                        frappe.show_alert({
                            message: __('Timer started'),
                            indicator: 'green'
                        });
                        
                        // Just reload the form - no manual field updates
                        frm.reload_doc();
                    } else if (r.message && r.message.error === 'timer_already_running') {
                        frappe.msgprint({
                            title: __('Timer Already Running'),
                            message: r.message.message,
                            indicator: 'orange'
                        });
                    }
                },
                error: function(r) {
                    frappe.msgprint({
                        title: __('Timer Error'),
                        message: r.message || __('Could not start timer'),
                        indicator: 'red'
                    });
                }
            });
        }
    });
}

function stop_timer(frm) {
    // Get active timer
    frappe.call({
        method: 'erpnext_agile.api.get_active_timer',
        args: {
            task_name: frm.doc.name
        },
        callback: function(r) {
            if (!r.message) {
                frappe.msgprint(__('No running timer found for this task.'));
                return;
            }
            
            let timer = r.message;
            
            // Ask for work description
            let d = new frappe.ui.Dialog({
                title: __('Stop Timer'),
                fields: [
                    {
                        fieldtype: 'HTML',
                        fieldname: 'timer_info',
                        options: `
                            <div class="alert alert-info">
                                <strong>Elapsed Time:</strong> ${timer.elapsed_time}
                            </div>
                        `
                    },
                    {
                        label: __('Work Description'),
                        fieldname: 'work_description',
                        fieldtype: 'Small Text',
                        reqd: 1,
                        description: 'Describe what you worked on'
                    }
                ],
                primary_action_label: __('Stop & Log Work'),
                primary_action: function(values) {
                    frappe.call({
                        method: 'erpnext_agile.api.stop_timer',
                        args: {
                            timer_name: timer.name,
                            work_description: values.work_description
                        },
                        callback: function(r) {
                            if (r.message && r.message.success) {
                                frappe.show_alert({
                                    message: __('Timer stopped. Logged: {0}', [r.message.time_spent]),
                                    indicator: 'green'
                                });
                                
                                // Reload to see work log
                                frm.reload_doc();
                            }
                        }
                    });
                    d.hide();
                },
                secondary_action_label: __('Cancel Timer'),
                secondary_action: function() {
                    frappe.confirm(
                        __('Are you sure you want to cancel the timer without logging work?'),
                        function() {
                            frappe.call({
                                method: 'erpnext_agile.api.cancel_timer',
                                args: {
                                    timer_name: timer.name
                                },
                                callback: function(r) {
                                    if (r.message && r.message.success) {
                                        frappe.show_alert({
                                            message: __('Timer cancelled'),
                                            indicator: 'orange'
                                        });
                                        frm.reload_doc();
                                    }
                                }
                            });
                            d.hide();
                        }
                    );
                }
            });
            d.show();
        }
    });
}

function show_timer_indicator(frm) {
    frappe.call({
        method: 'erpnext_agile.api.get_active_timer',
        args: { task_name: frm.doc.name },
        callback: function(r) {
            if (r.message) {
                let timer = r.message;
                
                frm.page.set_indicator(
                    __('Timer Running: {0}', [timer.elapsed_time]), 
                    'red'
                );

                frm.page.clear_inner_toolbar();
                frm.page.add_inner_button(__('Stop Timer'), function() {
                    stop_timer(frm);
                });
                
                // Clear existing interval first to prevent duplicates
                if (frm._timer_interval) {
                    clearInterval(frm._timer_interval);
                }

                // Set new interval
                frm._timer_interval = setInterval(function() {
                    if (frm.doc.custom_timer_status === 1) {
                        // Re-run the function to fetch fresh time
                        show_timer_indicator(frm);
                    } else {
                        clearInterval(frm._timer_interval);
                        frm._timer_interval = null;
                    }
                }, 60000); 
            }
        }
    });
}

function sync_to_github(frm) {
    frappe.confirm(
        __('Create GitHub issue for {0}?', [frm.doc.issue_key]),
        function() {
            frappe.call({
                method: 'erpnext_agile.api.sync_agile_issue_to_github',
                args: {
                    task_name: frm.doc.name
                },
                callback: function(r) {
                    if (r.message) {
                        frappe.show_alert({
                            message: __('GitHub issue created successfully'),
                            indicator: 'green'
                        });
                        frm.reload_doc();
                    }
                },
                error: function(r) {
                    frappe.msgprint({
                        title: __('GitHub Sync Failed'),
                        message: r.message || __('Could not sync to GitHub'),
                        indicator: 'red'
                    });
                }
            });
        }
    );
}

function show_agile_fields(frm) {
    frm.toggle_display('agile_details_section', true);
    frm.toggle_display('agile_planning_section', true);
    frm.toggle_display('time_tracking_section', true);
}

function hide_agile_fields(frm) {
    frm.toggle_display('agile_details_section', false);
    frm.toggle_display('agile_planning_section', false);
    frm.toggle_display('time_tracking_section', false);
}

function add_agile_indicators(frm) {
    // Add priority indicator
    if (frm.doc.issue_priority) {
        let color = get_priority_color(frm.doc.issue_priority);
        frm.page.set_indicator(frm.doc.issue_priority, color);
    }
}

function get_priority_color(priority) {
    const colors = {
        'Critical': 'red',
        'High': 'orange',
        'Medium': 'yellow',
        'Low': 'blue'
    };
    return colors[priority] || 'gray';
}

function get_github_issue_url(frm) {
    return `https://github.com/${frm.doc.github_repo}/issues/${frm.doc.github_issue_number}`;
}

function load_project_agile_config(frm) {
    // Load project-specific configurations
    frappe.call({
        method: 'frappe.client.get',
        args: {
            doctype: 'Project',
            name: frm.doc.project
        },
        callback: function(r) {
            if (r.message) {
                // Set default values based on project config
                if (!frm.doc.issue_type && r.message.default_issue_type) {
                    frm.set_value('issue_type', r.message.default_issue_type);
                }
            }
        }
    });
}

// ============================================
// VERSION CONTROL FUNCTIONS
// ============================================

// function show_version_history(frm) {
//     frappe.call({
//         method: 'erpnext_agile.version_control.get_version_history',
//         args: { task_name: frm.doc.name },
//         callback: function(r) {
//             if (!r.message || r.message.length === 0) {
//                 frappe.msgprint(__('No version history available'));
//                 return;
//             }
            
//             let history = r.message;
            
//             let d = new frappe.ui.Dialog({
//                 title: __('Version History'),
//                 size: 'large',
//                 fields: [
//                     {
//                         fieldtype: 'HTML',
//                         fieldname: 'version_list'
//                     }
//                 ]
//             });
            
//             let html = '<table class="table table-bordered table-hover">';
//             html += '<thead><tr><th>Version</th><th>Created By</th><th>Date</th><th>Description</th><th>Actions</th></tr></thead>';
//             html += '<tbody>';
            
//             history.forEach(function(v) {
//                 html += `<tr>
//                     <td><strong>v${v.version_number}</strong></td>
//                     <td>${frappe.user_info(v.created_by).fullname}</td>
//                     <td>${frappe.datetime.str_to_user(v.created_at)}</td>
//                     <td>${v.change_description || 'No description'}</td>
//                     <td>
//                         <button class="btn btn-xs btn-primary restore-version-btn" data-version="${v.version_number}">
//                             <i class="fa fa-undo"></i> Restore
//                         </button>
//                         <button class="btn btn-xs btn-default compare-version-btn" data-version="${v.version_number}">
//                             <i class="fa fa-exchange"></i> Compare
//                         </button>
//                     </td>
//                 </tr>`;
//             });
            
//             html += '</tbody></table>';
//             d.fields_dict.version_list.$wrapper.html(html);
            
//             // Add click handlers
//             d.$wrapper.find('.restore-version-btn').on('click', function() {
//                 let version_num = $(this).data('version');
//                 restore_version_from_dialog(frm, version_num, d);
//             });
            
//             d.$wrapper.find('.compare-version-btn').on('click', function() {
//                 let version_num = $(this).data('version');
//                 compare_version(frm.doc.name, version_num);
//             });
            
//             d.show();
//         }
//     });
// }

// function create_version_snapshot(frm) {
//     let d = new frappe.ui.Dialog({
//         title: __('Create Version Snapshot'),
//         fields: [
//             {
//                 label: __('Description'),
//                 fieldname: 'description',
//                 fieldtype: 'Text',
//                 reqd: 1,
//                 description: 'Describe what this version represents'
//             }
//         ],
//         primary_action_label: __('Create'),
//         primary_action: function(values) {
//             frappe.call({
//                 method: 'erpnext_agile.version_control.create_issue_version',
//                 args: {
//                     task_name: frm.doc.name,
//                     change_description: values.description
//                 },
//                 callback: function(r) {
//                     if (r.message) {
//                         frappe.show_alert({
//                             message: __('Version snapshot created'),
//                             indicator: 'green'
//                         });
//                         d.hide();
//                     }
//                 }
//             });
//         }
//     });
//     d.show();
// }

// function show_restore_dialog(frm) {
//     frappe.call({
//         method: 'erpnext_agile.version_control.get_version_history',
//         args: { task_name: frm.doc.name },
//         callback: function(r) {
//             if (!r.message || r.message.length === 0) {
//                 frappe.msgprint(__('No versions available to restore'));
//                 return;
//             }
            
//             let versions = r.message;
            
//             let d = new frappe.ui.Dialog({
//                 title: __('Restore Version'),
//                 fields: [
//                     {
//                         label: __('Select Version'),
//                         fieldname: 'version_number',
//                         fieldtype: 'Select',
//                         options: versions.map(v => `${v.version_number} - ${v.change_description || 'No description'}`).join('\n'),
//                         reqd: 1
//                     },
//                     {
//                         fieldtype: 'HTML',
//                         fieldname: 'warning',
//                         options: '<div class="alert alert-warning"><i class="fa fa-exclamation-triangle"></i> <strong>Warning:</strong> Current state will be backed up before restore.</div>'
//                     }
//                 ],
//                 primary_action_label: __('Restore'),
//                 primary_action: function(values) {
//                     let version_num = parseInt(values.version_number.split(' - ')[0]);
                    
//                     frappe.confirm(
//                         __('Are you sure you want to restore to version {0}? This will create a backup of the current state.', [version_num]),
//                         function() {
//                             frappe.call({
//                                 method: 'erpnext_agile.version_control.restore_issue_version',
//                                 args: {
//                                     task_name: frm.doc.name,
//                                     version_number: version_num
//                                 },
//                                 callback: function(r) {
//                                     if (r.message) {
//                                         frappe.show_alert({
//                                             message: __('Issue restored to version {0}', [version_num]),
//                                             indicator: 'green'
//                                         });
//                                         frm.reload_doc();
//                                         d.hide();
//                                     }
//                                 }
//                             });
//                         }
//                     );
//                 }
//             });
//             d.show();
//         }
//     });
// }

// function restore_version_from_dialog(frm, version_number, parent_dialog) {
//     frappe.confirm(
//         __('Are you sure you want to restore to version {0}? This will create a backup of the current state.', [version_number]),
//         function() {
//             frappe.call({
//                 method: 'erpnext_agile.version_control.restore_issue_version',
//                 args: {
//                     task_name: frm.doc.name,
//                     version_number: version_number
//                 },
//                 callback: function(r) {
//                     if (r.message) {
//                         frappe.show_alert({
//                             message: __('Issue restored to version {0}', [version_number]),
//                             indicator: 'green'
//                         });
//                         frm.reload_doc();
//                         if (parent_dialog) parent_dialog.hide();
//                     }
//                 }
//             });
//         }
//     );
// }

// function compare_version(task_name, version_number) {
//     frappe.call({
//         method: 'erpnext_agile.version_control.compare_with_current',
//         args: {
//             task_name: task_name,
//             version_number: version_number
//         },
//         callback: function(r) {
//             if (!r.message) {
//                 frappe.msgprint(__('No differences found'));
//                 return;
//             }
            
//             let diff = r.message;
            
//             let d = new frappe.ui.Dialog({
//                 title: __('Version Comparison (v{0} vs Current)', [version_number]),
//                 size: 'large',
//                 fields: [
//                     {
//                         fieldtype: 'HTML',
//                         fieldname: 'diff_view'
//                     }
//                 ]
//             });
            
//             let html = '<table class="table table-bordered">';
//             html += '<thead><tr><th>Field</th><th>Change Type</th><th>Old Value</th><th>New Value</th></tr></thead>';
//             html += '<tbody>';
            
//             if (diff.length === 0) {
//                 html += '<tr><td colspan="4" class="text-center text-muted">No changes detected between this version and current state.</td></tr>';
//             } else {
//                 diff.forEach(function(change) {
//                     let badge_class = change.change_type === 'added' ? 'success' : 
//                                      change.change_type === 'removed' ? 'danger' : 'warning';
                    
//                     let row_class = change.change_type === 'added' ? 'table-success' : 
//                                    change.change_type === 'removed' ? 'table-danger' : 'table-warning';
                    
//                     html += `<tr class="${row_class}">
//                         <td><strong>${change.field}</strong></td>
//                         <td><span class="badge badge-${badge_class}">${change.change_type}</span></td>
//                         <td><code>${change.old_value}</code></td>
//                         <td><code>${change.new_value}</code></td>
//                     </tr>`;
//                 });
//             }
            
//             html += '</tbody></table>';
            
//             d.fields_dict.diff_view.$wrapper.html(html);
//             d.show();
//         }
//     });
// }

function add_workflow_transition_buttons(frm) {
    // First get the workflow scheme from project
    frappe.db.get_value('Project', frm.doc.project, 'workflow_scheme')
        .then(result => {
            const workflow_scheme = result.message.workflow_scheme;
            
            if (!workflow_scheme) {
                console.log('No workflow scheme found for project');
                return;
            }
            frappe.call({
                method: 'erpnext_agile.erpnext_agile.doctype.agile_workflow_scheme.agile_workflow_scheme.get_available_transitions',
                args: {
                    workflow_scheme: workflow_scheme,
                    from_status: frm.doc.issue_status,
                    task_name: frm.doc.name
                },
                callback: (r) => {
                    if (r.message && r.message.length > 0) {
                        r.message.forEach(transition => {
                            frm.page.add_inner_button(
                                transition.transition_name,
                                () => {
                                    show_transition_dialog(frm, transition);
                                },
                                'Workflow'
                            );
                        });
                    }
                }
            });
        });
}

function show_transition_dialog(frm, transition) {
    let additional_field_flag = false;
    frappe.call({
        method:"erpnext_agile.overrides.task.map_agile_status_to_task_status",
        args:{
            agile_status:transition.to_status,
        },
        callback(r){
            const additional_field_flag = (r.message === "Completed");

            let d = new frappe.ui.Dialog({
                title: __(transition.transition_name),
                fields: [
                    {
                        fieldtype: 'HTML',
                        fieldname: 'transition_info',
                        options: `
                            <p>
                                <b>Transition:</b> ${frm.doc.issue_status} → ${transition.to_status}<br>
                                ${transition.required_permission ?
                                    `<b>Required Permission:</b> ${transition.required_permission}<br>` : ''}
                            </p>
                        `
                    },
                    {
                        fieldtype: 'Date',
                        label: __('Completed On'),
                        fieldname: 'completed_on',
                        mandatory_depends_on: ()=> additional_field_flag,
                        depends_on: () => additional_field_flag
                    },
                    {
                        fieldtype: 'Link',
                        label: __('Completed by'),
                        fieldname: 'completed_by',
                        options: 'User',
                        depends_on: () => additional_field_flag
                    },
                    {
                        fieldtype: 'Small Text',
                        label: __('Comment (Optional)'),
                        fieldname: 'comment'
                    }
                ],
                primary_action_label: __('Transition'),
                primary_action(values) {
                    frappe.call({
                        method: 'erpnext_agile.overrides.task.transition_task_status',
                        args: {
                            task_name: frm.doc.name,
                            to_status: transition.to_status,
                            comment: values.comment,
                            completed_by: values.completed_by,
                            completed_on: values.completed_on
                        },
                        callback: (r) => {
                            if (r.message && r.message.success) {
                                frappe.show_alert({
                                    message: r.message.message,
                                    indicator: 'green'
                                });
                                d.hide();
                                frm.reload_doc();
                            }
                        }
                    });
                }
            });

            d.show();
        }
    });
}

function filter_status_dropdown(frm) {
    if (!frm.doc.project || frm.is_new()) {
        return;
    }
    
    // Get project's workflow scheme
    frappe.db.get_value('Project', frm.doc.project, 'workflow_scheme', (r) => {
        if (r && r.workflow_scheme) {
            // Get allowed statuses
            frappe.call({
                method: 'erpnext_agile.overrides.task.get_task_allowed_statuses',
                args: {
                    task_name: frm.doc.name
                },
                callback: (r) => {
                    if (r.message) {
                        // Set query filter for issue_status field
                        frm.set_query('issue_status', () => {
                            return {
                                filters: {
                                    'name': ['in', r.message]
                                }
                            };
                        });
                        
                        // Show indicator if status is restricted
                        if (r.message.length < 10) {  // Assuming fewer than 10 means restricted
                            frm.dashboard.add_indicator(
                                __('Workflow Active: {0} statuses available', [r.message.length]),
                                'blue'
                            );
                        }
                    }
                }
            });
        }
    });
}
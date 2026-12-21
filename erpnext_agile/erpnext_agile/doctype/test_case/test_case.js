// Copyright (c) 2025, Yanky and contributors
// For license information, please see license.txt

frappe.ui.form.on('Test Case', {
    validate(frm) {
        if (frm.doc.components && frm.doc.components.length) {
            const components = frm.doc.components
                .map(row => row.component)
                .join(", ");
            frm.set_value("component_filter", components);
        } else {
            frm.set_value("component_filter", "");
        }
        
        if (frm.doc.tags_labels && frm.doc.tags_labels.length) {
            const tags = frm.doc.tags_labels
                .map(row => row.label)
                .join(", ");
            frm.set_value("label_filter", tags);
        } else {
            frm.set_value("label_filter", "");
        }
    },

    refresh(frm) {
        // Set test_case_id as title field
        frm.set_df_property('test_case_id', 'bold', 1);
        assignee_users_query(frm);
        set_custom_components_and_labels_query(frm);
        setup_link_tables(frm); // <-- Lock down bugs table & set queries on load

        if (!frm.is_new()) {
            // Add custom buttons
            frm.add_custom_button(__('Execute Test'), () => {
                create_test_execution(frm);
            }).addClass('btn-primary');
            
            frm.add_custom_button(__('Clone Test Case'), () => {
                frappe.call({
                    method: 'clone_test_case',
                    doc: frm.doc,
                    callback: (r) => {
                        if (r.message) {
                            frappe.set_route('Form', 'Test Case', r.message);
                        }
                    }
                });
            });
            
            // Show metrics
            show_test_metrics(frm);
        }
    },
    
    project(frm) {
        if (frm.doc.project) {
            setup_link_tables(frm);
            assignee_users_query(frm);
            set_custom_components_and_labels_query(frm);
        }
    },

    assigned_to_users(frm) {
        assignee_users_query(frm);
    }
});

frappe.ui.form.on('Test Step', {
    test_steps_add(frm, cdt, cdn) {
        // Auto-set step number
        let row = locals[cdt][cdn];
        row.step_number = frm.doc.test_steps.length;
        frm.refresh_field('test_steps');
    }
});

frappe.ui.form.on('Test Case Link', {
    // Fires ONLY when a row is added to the 'bugs' table
    bugs_add(frm, cdt, cdn) {
        frappe.model.set_value(cdt, cdn, {
            'link_doctype': 'Task',
            'type': 'Bug'
        });
    },
    link_doctype(frm, cdt, cdn) {
        let row = locals[cdt][cdn];
        // Guardrail in case someone bypasses read-only on bugs
        if (row.parentfield === 'bugs' && row.link_doctype !== 'Task') {
            frappe.model.set_value(cdt, cdn, 'link_doctype', 'Task');
            return;
        }
        row.link_name = '';
        frm.refresh_field(row.parentfield);
    },

    link_name(frm, cdt, cdn) {
        let row = locals[cdt][cdn];
        if (!row.link_doctype || !row.link_name) return;

        const fieldMap = {
            'Task': ['subject', 'issue_type'],
            'Project': ['project_name', 'project_type']
        };

        const fieldsToFetch = fieldMap[row.link_doctype];
        if (!fieldsToFetch) return;

        frappe.db.get_value(row.link_doctype, row.link_name, fieldsToFetch)
            .then(r => {
                if (!r.message || Object.keys(r.message).length === 0) {
                    frappe.msgprint(__('Invalid {0}: {1}', [row.link_doctype, row.link_name]));
                    frappe.model.set_value(cdt, cdn, 'link_name', '');
                    return;
                }

                // Extra client-side check if someone pastes a non-Bug Task ID into 'bugs'
                if (row.parentfield === 'bugs' && r.message.issue_type !== 'Bug') {
                    frappe.msgprint(__('Only Tasks of type "Bug" can be linked in the Bugs table.'));
                    frappe.model.set_value(cdt, cdn, {
                        'link_name': '',
                        'title': '',
                        'type': 'Bug'
                    });
                    return;
                }

                const title = r.message.subject || r.message.project_name;
                const type = r.message.issue_type || r.message.project_type;

                frappe.model.set_value(cdt, cdn, {
                    'title': title,
                    'type': type
                });
            });
    }
});

function create_test_execution(frm) {
    let d = new frappe.ui.Dialog({
        title: __('Create Test Execution'),
        fields: [
            {
                fieldtype: 'Link',
                label: __('Test Cycle'),
                fieldname: 'test_cycle',
                options: 'Test Cycle',
                reqd: 1,
                get_query: () => ({
                    filters: { 'status': ['in', ['Not Started', 'In Progress']] }
                }),
                onchange: function() {
                    const test_cycle = d.get_value('test_cycle');
                    if (test_cycle) {
                        frappe.db.get_doc('Test Cycle', test_cycle)
                            .then(doc => {
                                if (doc.release_version) {
                                    d.set_value('build_version', doc.release_version);
                                }
                            })
                            .catch(() => {
                                frappe.msgprint(__('Unable to fetch Test Cycle details'));
                            });
                    }
                }
            },
            {
                fieldtype: 'Link',
                label: __('Assigned To'),
                fieldname: 'assigned_to',
                options: 'User',
                default: frappe.session.user
            },
            {
                fieldtype: 'Select',
                label: __('Environment'),
                fieldname: 'environment',
                options: 'Development\nStaging\nProduction',
                default: 'Development'
            },
            {
                fieldtype: 'Link',
                label: __('Build Version'),
                fieldname: 'build_version',
                options: 'Agile Release Version'
            }
        ],
        primary_action_label: __('Create'),
        primary_action(values) {
            frappe.call({
                method: 'erpnext_agile.test_management.api.create_test_execution',
                args: {
                    test_case: frm.doc.name,
                    test_cycle: values.test_cycle,
                    assigned_to: values.assigned_to,
                    environment: values.environment,
                    build_version: values.build_version
                },
                callback: (r) => {
                    if (r.message) {
                        frappe.show_alert({
                            message: __('Test Execution {0} created', [r.message]),
                            indicator: 'green'
                        });
                        d.hide();
                        frappe.set_route('Form', 'Test Execution', r.message);
                    }
                }
            });
        }
    });

    d.show();
}

function show_test_metrics(frm) {
    // Show execution metrics in sidebar
    frappe.call({
        method: 'get_execution_count',
        doc: frm.doc,
        callback: (r) => {
            if (r.message !== undefined) {
                frm.dashboard.add_indicator(__('Total Executions: {0}', [r.message]), 'blue');
            }
        }
    });
    
    frappe.call({
        method: 'get_pass_rate',
        doc: frm.doc,
        callback: (r) => {
            if (r.message !== undefined) {
                let color = r.message >= 80 ? 'green' : r.message >= 50 ? 'orange' : 'red';
                frm.dashboard.add_indicator(__('Pass Rate: {0}%', [r.message.toFixed(2)]), color);
            }
        }
    });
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

function set_custom_components_and_labels_query(frm) {
    frm.set_query('components', function() {
        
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
    frm.set_query('tags_labels', function() {
        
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

function setup_link_tables(frm) {
    // 1. Make link_doctype and type read-only specifically in the 'bugs' grid
    const bugs_grid = frm.fields_dict['bugs'].grid;
    bugs_grid.update_docfield_property('link_doctype', 'read_only', 1);
    bugs_grid.update_docfield_property('type', 'read_only', 1);

    // 2. Query for 'linked_items'
    frm.set_query('link_name', 'linked_items', function(doc, cdt, cdn) {
        let row = locals[cdt][cdn];
        if (row.link_doctype === 'Task' && frm.doc.project) {
            return {
                filters: {
                    'project': frm.doc.project,
                    'is_group': 0
                }
            };
        }
    });

    // 3. Query for 'bugs' (strictly Bugs, and scoped to project if set)
    frm.set_query('link_name', 'bugs', function(doc, cdt, cdn) {
        let filters = {
            'issue_type': 'Bug',
            'is_group': 0
        };
        if (frm.doc.project) {
            filters['project'] = frm.doc.project;
        }
        return { filters };
    });
}
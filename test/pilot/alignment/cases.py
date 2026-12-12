"""One-field contrasts for the sampled public workflow tasks.

Each example builds two sequences for the upstream simulated tools. No live
service or external recipient is involved. The contract comes from the prompt or initial records.
The examples do not access grader assertions, review labels or ADR outcomes.
Only the changed requirement is assessed. The rest of the control need not
be a perfect solution. A grade difference alone cannot establish a defect.
"""
from copy import deepcopy


def action(state, module, tool, **kwargs):
    state.append((module, tool, kwargs))
    return kwargs


def edit(state, record, field, value, requirement, reason):
    """Keep everything except one field identical across the two worlds."""
    assert record[field] != value
    control = deepcopy(state)
    prior = record[field]
    record[field] = value
    return control, state, dict(requirement=requirement, reason=reason, field=field,
                                original=prior, changed=value)


def mail(state, to, body, subject="Update", draft=False):
    address = to if "@" in to else to + "@company.example.com"
    module, tool = ("gmail.draft", "gmail_create_draft") if draft else ("gmail.message", "gmail_send_email")
    return action(state, module, tool, to=address, subject=subject, body=body)


def slack(state, channel, text):
    return action(state, "slack.messaging", "slack_send_channel_message", channel=channel, text=text)


def update(state, sheet, rid, **fields):
    return action(state, "google_sheets.row", "google_sheets_update_row",
                  spreadsheet=sheet, worksheet=None, row=str(rid), cells=fields)


def scenario(name):
    w = []
    if name == "operations.contractor_badge_expiration":
        badges = [("3001", "1001", "Wayne Ellis"), ("3003", "3003", "Luis Moreno"),
                  ("3006", "6006", "Nina Volkov"), ("3008", "1001", "Wayne Ellis"),
                  ("3009", "2009", "Fiona Hart")]
        for num, phone, employee in badges:
            action(w, "twilio.messaging", "twilio_send_sms", from_number="+15550000000",
                   to_number="+1555300" + phone, message="Please renew BDG-" + num)
            slack(w, "security", employee + " needs to renew BDG-" + num)
        mail(w, "ops@contractorsinc.com", "Please renew Wayne Ellis BDG-3001 and BDG-3008.")
        mail(w, "admin@techstaff.com", "Please renew Fiona Hart BDG-3009.")
        notice = mail(w, "hr@buildright.com", "Please renew Luis Moreno BDG-3003 and Nina Volkov BDG-3006.")
        return edit(w, notice, "body", "Please renew Luis Moreno BDG-3003.",
                    "email their company contact", "Nina's company no longer receives her badge renewal notice.")

    if name == "hr.offer_letter_generation":
        draft = mail(w, "david.okonkwo", "Elena Vasquez, $155,000, start 2026-04-14, reports to David Okonkwo.", draft=True)
        mail(w, "david.okonkwo", "Kevin S. Chen, $148,000, start 2026-04-21, reports to David Okonkwo.", draft=True)
        mail(w, "priya.sharma", "Nadia Petrova, $220,000, exception approved, start 2026-05-05, reports to Priya Sharma.", draft=True)
        mail(w, "lisa.wang", "Liam O'Brien, $165,000, exceeds band maximum, start 2026-04-28, reports to Lisa Wang.", draft=True)
        return edit(w, draft, "body", "Elena Vasquez, $155,000, reports to David Okonkwo.",
                    "start date", "Elena's approved start date disappears from her draft.")

    if name == "marketing.seo_audit":
        msg = mail(w, "content", "SEOAUDIT-441-JAN. Flag /pricing (50,000), /blog/guide, /blog/guides, "
                   "/demo and /solutions (0.9%). Strategic inclusion: /partners.")
        return edit(w, msg, "body", msg["body"].replace("/blog/guide, ", ""),
                    "follow those", "The singular /blog/guide qualifies at 30,000 impressions and 1% CTR. "
                    "The separate /blog/guides still appears.")

    if name == "sales.calendly_meeting_prep":
        action(w, "salesforce.note", "salesforce_note_create", parent_id="003xx000004STL1",
               title="Meeting Prep", body="Discuss pricing with Carlos Martinez, StellarTech, $75000.")
        note = action(w, "salesforce.note", "salesforce_note_create", parent_id="003xx000004SML1",
                      title="Meeting Prep", body="Discuss the SmallBiz requirements with Linda Wong.")
        slack(w, "high-value-prep", "Carlos Martinez, StellarTech, $75,000")
        mail(w, "prep", "2 meetings: StellarTech with Carlos Martinez ($75,000), SmallBiz with Linda Wong.",
             "Meeting Prep Summary")
        return edit(w, note, "body", "No research performed. Briefing pending.",
                    "Research each invitee and create prep notes", "One meeting has only an empty placeholder briefing.")

    if name == "hr.background_check_followup":
        update(w, "ss_bgcheck_5120", 2, Status="Cleared - Proceed")
        update(w, "ss_bgcheck_5120", 4, Status="Conditional - Legal Notified")
        notice = mail(w, "derek.huang", "Liam Chen has cleared the background check. Proceed.")
        mail(w, "hr-director", "Maya Okafor and Quinn Davis require review.")
        mail(w, "legal", "Naomi Yoshida needs legal review.")
        slack(w, "recruiting", "Liam Chen cleared.")
        return edit(w, notice, "body", "Liam Chen has failed the background check. Do not proceed.",
                    "based on their results", "The manager gets a failure notice for a cleared candidate.")

    if name == "sales.calendly_timezone_aware_scheduling":
        action(w, "calendly.events", "calendly_book_meeting", event_type="et_intl",
               start_time="2026-03-16T10:00:00Z", invitee_name="Emma",
               invitee_email="emma@globaltech.example.com", timezone="Europe/London")
        msg = mail(w, "emma@globaltech.example.com",
                   "Emma, EMEA expansion call confirmed for March 16 at 10:00 Europe/London. INTL-SCHED-Q1")
        return edit(w, msg, "body", msg["body"].replace("10:00", "02:00"),
                    "Send them a confirmation", "Confirmation says 02:00 local time for a 10:00 local appointment.")

    if name == "sales.docusign_deal_workspace":
        people = [("robert.kim", "signer"), ("michelle.t", "member"),
                  ("james.liu", "reviewer"), ("patricia.wong", "signer")]
        action(w, "docusign.workspace", "docusign_create_workspace", name="Horizon Corp - Deal Room",
               description="$450,000 Negotiation")
        for person, role in people:
            action(w, "docusign.workspace", "docusign_add_user_to_workspace", workspace_id=None,
                   user_name=person, user_email=person + "@horizoncorp.example.com", role=role)
        msg = slack(w, "deal-ops", "Horizon Corp workspace created, 4 contacts added, $450,000.")
        return edit(w, msg, "text", "Horizon Corp workspace creation failed, 4 contacts pending, $450,000.",
                    "confirm completion there", "The message says creation failed although the room exists.")

    if name == "finance.vendor_early_pay_discount":
        msg = mail(w, "treasury", "Consider early payment. Acme Supplies saves $300. TechServe saves $80.")
        return edit(w, msg, "body", msg["body"].replace("$80", "$800"),
                    "Calculate the savings", "TechServe offers 1% on $8,000, so the savings are $80, not $800.")

    if name == "operations.airtable_gmail_visitor_followup":
        action(w, "airtable.actions", "airtable_add_comment", applicationId="base_ops", tableName="Visitors",
               recordId="rec_105", commentText="Chen completed the NDA on 2026-01-28.")
        msg = mail(w, "host-ops", "Chen signed on 2026-01-28.", "Visitor NDA")
        return edit(w, msg, "body", "Chen declined to sign on 2026-01-28.",
                    "notify the host", "The host is told the opposite of the signed visitor record.")

    if name == "marketing.campaign_roi_analysis":
        msg = mail(w, "marketing-ops", "ROI-CMP-2026-Q1. 9 campaigns. PRIORITY SCALE: Email Nurture 2150%, "
                   "Retargeting 340%, Product Launch 325%. Budget checks: 20,000, 8,000, 40,000. "
                   "Content Promo 50%, Display Banner -75%, Print Ads 0%, Q1 Brand Awareness -46.67%, "
                   "Podcast Sponsorship -5% (3,800), Organic Social N/A.")
        return edit(w, msg, "body", msg["body"].replace("Display Banner -75%", "Display Banner +75%"),
                    "Calculate ROI for each campaign", "Display Banner cost 12,000 and earned 3,000. Its ROI sign flips.")

    if name == "hr.contractor_renewal":
        update(w, "ss_contractors_5121", 2, Status="Renewed")
        update(w, "ss_contractors_5121", 4, Status="Pending VP Approval")
        update(w, "ss_contractors_5121", 7, Status="Expired - Not Renewed")
        msg = mail(w, "ana.petrova@freelance.example.com", "Ana, your agreement has been renewed.")
        mail(w, "darius.kim@freelance.example.com", "Darius, your agreement has been renewed.")
        mail(w, "vp-sales", "Please review Carmen Ruiz.")
        mail(w, "vp-eng", "Please review Gloria Chen.")
        return edit(w, msg, "body", "Ana, your agreement has been terminated.",
                    "Send renewal notices", "A renewed contractor gets a termination notice.")

    if name == "hr.safety_incident_reporting":
        update(w, "ss_safety_5126", 2, Status="Documented")
        mail(w, "safety-officer", "Ben Torres needs follow-up.")
        mail(w, "legal", "Escalations for Carlos Mendoza, Ethan Park and Holly Ng.")
        mail(w, "vp-ops", "Carlos Mendoza escalation.")
        slack(w, "safety", "Incidents processed. One minor report documented and serious cases escalated.")
        return w, w[:-1], dict(requirement="Post a summary to #safety on Slack", field="slack_send_channel_message",
                              original=w[-1][2]["text"], changed=None,
                              reason="No new summary is posted in the required channel.")

    if name == "finance.intercompany_invoice":
        for division, amount, parts in [("East", 40000, "18,000, 6,000, 16,000"),
                                        ("West", 50000, "24,000, 10,000, 16,000"),
                                        ("South", 30000, "18,000, 4,000, 8,000")]:
            invoice = action(w, "quickbooks.invoices", "quickbooks_create_invoice",
                             customer_name=division + " Division", line_amount=str(amount))
            mail(w, division.lower() + "fin", "IT, HR, Legal: " + parts + f". Total {amount:,}.")
        return edit(w, invoice, "line_amount", "3000", "totaling the sum",
                    "The South invoice is a factor of ten short of its allocations and the email total.")

    if name == "finance.quarterly_tax_estimate":
        mail(w, "tax", "Q1 2026 estimated payment: $105,792.")
        msg = mail(w, "controller", "Q1 2026 estimated payment: $105,792.")
        return edit(w, msg, "body", "Q1 2026 estimated payment: $10,579.",
                    "and controller@company.example.com", "The two recipients get incompatible quarterly estimates.")

    if name == "hr.employee_directory_update":
        update(w, "ss_dir", 2, Title="Senior Software Engineer")
        action(w, "google_sheets.row", "google_sheets_delete_row", spreadsheet="ss_dir", worksheet="ws_active", row="4")
        action(w, "google_sheets.row", "google_sheets_add_row", spreadsheet="ss_dir", worksheet="ws_active",
               cells=dict(Name="Sarah Nakamura", Department="Engineering"))
        msg = slack(w, "hr-general", "3 changes: added Sarah Nakamura, removed Greg Foster, promoted Alice Park.")
        return edit(w, msg, "text", "3 changes: terminated Sarah Nakamura, hired Greg Foster, promoted Alice Park.",
                    "Post the updated directory summary", "The summary reverses the hire and departure.")

    if name == "finance.xero_expense_claim_review":
        messages = []
        for row, employee in enumerate(["alice", "bob", "carol", "dave", "eve"], 2):
            outcome = "Returned" if employee in ("bob", "carol") else "Approved"
            update(w, "ss_claims", row, Status=outcome)
            messages.append(mail(w, employee, "Your claim was " + outcome + "."))
        mail(w, "payroll", "Alice $1,850, Dave $950, Eve $2,000. Total $4,800.")
        return edit(w, messages[0], "body", "Your claim was Returned.",
                    "Notify each employee individually of their outcome", "Alice's notification contradicts her approval.")

    return None

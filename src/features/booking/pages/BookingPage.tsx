// @ts-nocheck
import { useState, useMemo } from "react";
import { useQuery, useMutation } from "convex/react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../../convex/api";

// Convex hides plain Error text in production; ConvexError carries a readable message in e.data
const errMsg = (e: unknown, fallback: string) => {
  const d = (e as any)?.data;
  return typeof d === "string" && d ? d : fallback;
};

import { useTheme } from "../../../App";

type Step = "details" | "datetime" | "review";

function toMins(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function StepDot({ n, current, done }: { n: number; current: number; done: boolean }) {
  const active = n === current;
  const bg     = done ? "#45ba50" : active ? "#45ba50" : "transparent";
  const border = done || active ? "#45ba50" : "var(--border)";
  const color  = done || active ? "#fff" : "var(--subtle)";
  return (
    <div style={{ width:"28px",height:"28px",borderRadius:"50%",background:bg,border:`2px solid ${border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:"12px",fontWeight:700,color,transition:"all 0.2s",flexShrink:0 }}>
      {done ? "✓" : n}
    </div>
  );
}

export function BookingPage() {
  const navigate        = useNavigate();
  const { slug }        = useParams<{ slug?: string }>();
  const { dark, toggle } = useTheme();

  // Org-specific public config (branding + rules + staff)
  const orgConfig   = useQuery(api.orgSettings.getPublicConfig, slug ? { slug } : {});
  const allBlocked  = useQuery(api.scheduling.listAllBlockedSlots, slug ? { orgSlug: slug } : "skip");
  const busyTimes   = useQuery(api.scheduling.listBusyTimes, slug ? { orgSlug: slug } : "skip");
  const bookVisit   = useMutation(api.scheduling.publicBook);

  const loading = orgConfig === undefined;

  // Derived values from config
  const orgName      = orgConfig?.branding?.appName ?? orgConfig?.org?.name ?? "Porta";
  const consentOrgName = orgConfig?.org?.name ?? orgName;
  const logoUrl      = orgConfig?.branding?.logoUrl ?? orgConfig?.org?.logoUrl ?? null;
  const primaryColor = orgConfig?.branding?.primaryColor ?? "#45ba50";
  const staff        = orgConfig?.staff ?? [];
  const purposes     = orgConfig?.rules?.allowedPurposes ?? ["Meeting","Interview","Delivery","Consultation","Site visit","Other"];
  const durations    = orgConfig?.rules?.allowedDurations ?? [30,60,90,120];
  const defaultDur      = orgConfig?.rules?.defaultDuration ?? 60;
const emailRequired   = orgConfig?.rules?.emailRequired   ?? false;
const phoneRequired   = orgConfig?.rules?.phoneRequired   ?? false;
const companyRequired = orgConfig?.rules?.companyRequired ?? false;
const purposeRequired = orgConfig?.rules?.purposeRequired ?? false;

  const [step, setStep]      = useState<Step>("details");
  const [submitting, setSub] = useState(false);
  const [error, setError]    = useState("");

  const [form, setForm] = useState({
    visitorName:"", visitorEmail:"", visitorPhone:"", whatsappOptIn:false,
    visitorCompany:"", purpose:"", hostStaffId:"",
    scheduledDate: (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })(),
    scheduledTime: (() => { const n=new Date(); const m=n.getMinutes(); n.setMinutes(m===0?0:m<=30?30:60,0,0); return n.toTimeString().slice(0,5); })(),
    duration: defaultDur, notes:"",
  });

  const set = (k: string, v: any) => setForm(f => ({
    ...f,
    [k]: v,
    ...(k === "visitorPhone" ? { whatsappOptIn: false } : {}),
  }));
  const today       = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const selectedHost = staff.find((s: any) => s._id === form.hostStaffId);

  const conflictReason = useMemo(() => {
    if (form.scheduledDate && form.scheduledTime && new Date(`${form.scheduledDate}T${form.scheduledTime}`).getTime() < Date.now() - 5 * 60 * 1000) return "That time has already passed";
    if (!form.scheduledDate || !form.scheduledTime || !form.hostStaffId) return null;
    const pickedMins = toMins(form.scheduledTime);
    const blocked = (allBlocked ?? []).find((b: any) => {
      if (b.staffId !== form.hostStaffId) return false;
      if (b.date !== form.scheduledDate)  return false;
      const start = toMins(b.startTimeStr), end = toMins(b.endTimeStr);
      return pickedMins >= start && pickedMins < end;
    });
    if (blocked) return blocked.reason ? `Blocked: ${blocked.reason}` : "This slot is blocked";
    const pickedTs = new Date(`${form.scheduledDate}T${form.scheduledTime}`).getTime();
    const clash = (busyTimes ?? []).find((v: any) => {
      if (v.hostId !== form.hostStaffId) return false;
      return Math.abs(v.scheduledDate - pickedTs) < 30 * 60 * 1000;
    });
    if (clash) return `${selectedHost?.name ?? "This person"} already has a visit around this time`;
    return null;
  }, [form.scheduledDate, form.scheduledTime, form.hostStaffId, allBlocked, busyTimes, selectedHost]);

  const handleSubmit = async () => {
    if (!form.visitorName || !form.scheduledDate || !form.scheduledTime) return;
    if (conflictReason) { setError(conflictReason); return; }
    setSub(true); setError("");
    try {
      const dt = new Date(`${form.scheduledDate}T${form.scheduledTime}`).getTime();
      const visitId = await bookVisit({
        visitorName:    form.visitorName,
        visitorEmail:   form.visitorEmail   || undefined,
        visitorPhone:   form.visitorPhone   || undefined,
        whatsappOptIn:  form.whatsappOptIn,
        visitorCompany: form.visitorCompany || undefined,
        purpose:        form.purpose        || undefined,
        hostStaffId:    (form.hostStaffId   || undefined) as any,
        scheduledDate:  dt,
        duration:       form.duration,
        notes:          form.notes          || undefined,
        orgSlug:        slug ?? undefined,
      });
      navigate("/confirmed", {
        state: { bookingId: visitId, name: form.visitorName, date: form.scheduledDate, time: form.scheduledTime, host: selectedHost?.name },
      });
    } catch (e) { setError(errMsg(e, "Something went wrong. Please try again.")); }
    finally { setSub(false); }
  };

  const canNext1 = !!form.visitorName && (!emailRequired || !!form.visitorEmail) && (!phoneRequired || !!form.visitorPhone) && (!companyRequired || !!form.visitorCompany) && (!purposeRequired || !!form.purpose);
  const canNext2 = !!form.scheduledDate && !!form.scheduledTime && !!form.duration && !conflictReason;
  const STEPS    = ["Your details", "Date & time", "Review & confirm"];
  const stepIdx  = step === "details" ? 0 : step === "datetime" ? 1 : 2;

  if (loading) return (
    <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",background:"var(--bg,#0d1117)"}}>
      <div style={{color:"#8b949e",fontSize:"0.9rem"}}>Loading...</div>
    </div>
  );

  // Org not found for this slug
  if (slug && orgConfig === null) return (
    <div style={{minHeight:"100vh",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",background:"var(--bg,#0d1117)",gap:12}}>
      <div style={{fontSize:"2rem"}}>🔍</div>
      <div style={{color:"#e6edf3",fontWeight:700,fontSize:"1.1rem"}}>Organisation not found</div>
      <div style={{color:"#8b949e",fontSize:"0.85rem"}}>The booking link <strong style={{color:"#e6edf3"}}>{slug}</strong> doesn't exist.</div>
    </div>
  );

  return (
    <div className="bk">
      <style>{`
        :root { --primary: ${primaryColor}; }
        .bk-next-btn { background: ${primaryColor} !important; }
        .bk-next-btn:hover { filter: brightness(1.1); }
        .bk-submit-btn { background: ${primaryColor} !important; }
        .bk-wa-consent { grid-column: 1 / -1; display: flex; align-items: flex-start; gap: 9px; color: var(--subtle, #8b949e); font-size: .78rem; line-height: 1.5; }
        .bk-wa-consent input { margin-top: 3px; flex: 0 0 auto; }
      `}</style>

      <div className="bk-header">
        {/* LEFT — Porta logo */}
        <div className="bk-header-left">
          <img src="/Porta.png" alt="Porta" style={{height:"28px",width:"auto"}} />
        </div>
        {/* DIVIDER */}
        <div className="bk-header-divider" />
        {/* RIGHT — org + sun/moon */}
        <div className="bk-header-right">
          <div className="bk-header-org">
            {logoUrl && <img src={logoUrl} alt={orgName} className="bk-header-org-logo" />}
            {orgName && orgName !== "Porta" && <span className="bk-header-org-name">{orgName}</span>}
          </div>
          <button className="bk-theme-btn" onClick={toggle} title={dark?"Light mode":"Dark mode"}>
            {dark ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
            )}
          </button>
        </div>
      </div>

      <div className="bk-body">
        <div className="bk-hero">
          <h1 className="bk-hero-title">Book a visit</h1>
          <p className="bk-hero-sub">
            {orgConfig?.rules?.approvalRequired
              ? `Fill in your details and ${orgName} will confirm your appointment.`
              : "Fill in your details to book your visit instantly."}
          </p>
        </div>

        <div className="bk-stepper">
          {STEPS.map((label, i) => (
            <div key={i} className="bk-step">
              <StepDot n={i+1} current={stepIdx+1} done={i < stepIdx} />
              <span className={"bk-step-label" + (i===stepIdx?" bk-step-label--on":"")}>{label}</span>
              {i < STEPS.length-1 && <div className="bk-step-line" />}
            </div>
          ))}
        </div>

        <div className="bk-card">
          {step === "details" && (
            <div className="bk-step-body">
              <div className="bk-step-title">Tell us about yourself</div>
              <div className="bk-fields">
                <div className="bk-field bk-field--full">
                  <label className="bk-label">Full name <span className="bk-req">*</span></label>
                  <input className="bk-input" placeholder="Jane Mensah" value={form.visitorName}
                    onChange={e => set("visitorName", e.target.value)} />
                </div>
                <div className="bk-field">
                  <label className="bk-label">Email address{emailRequired && <span className="bk-req"> *</span>}</label>
                  <input className="bk-input" type="email" placeholder="jane@company.com" value={form.visitorEmail}
                    onChange={e => set("visitorEmail", e.target.value)} />
                </div>
                <div className="bk-field">
                  <label className="bk-label">Phone number{phoneRequired && <span className="bk-req"> *</span>}</label>
                  <input className="bk-input" type="tel" placeholder="+233 55 000 0000" value={form.visitorPhone}
                    onChange={e => set("visitorPhone", e.target.value)} />
                </div>
                {!!form.visitorPhone.trim() && (
                  <label className="bk-wa-consent">
                    <input type="checkbox" checked={form.whatsappOptIn}
                      onChange={e => set("whatsappOptIn", e.target.checked)} />
                    <span>
                      I agree to receive WhatsApp updates about this appointment from {consentOrgName}. This is optional; I can withdraw consent by contacting {consentOrgName}.
                    </span>
                  </label>
                )}
                <div className="bk-field">
                  <label className="bk-label">Company / Organisation{companyRequired && <span className="bk-req"> *</span>}</label>
                  <input className="bk-input" placeholder="Acme Corp" value={form.visitorCompany}
                    onChange={e => set("visitorCompany", e.target.value)} />
                </div>
                <div className="bk-field">
                  <label className="bk-label">Purpose of visit{purposeRequired && <span className="bk-req"> *</span>}</label>
                  <select className="bk-input bk-select" value={form.purpose}
                    onChange={e => set("purpose", e.target.value)}>
                    <option value="">Select a purpose</option>
                    {purposes.map((p: string) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <div className="bk-field bk-field--full">
                  <label className="bk-label">Who are you visiting?</label>
                  <select className="bk-input bk-select" value={form.hostStaffId}
                    onChange={e => set("hostStaffId", e.target.value)}>
                    <option value="">Select a person</option>
                    {staff.map((s: any) => (
                      <option key={s._id} value={s._id}>
                        {s.name}{s.department ? " — " + s.department : ""}{s.title ? " · " + s.title : ""}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="bk-card-footer">
                <div />
                <button className="bk-next-btn" disabled={!canNext1} onClick={() => setStep("datetime")}>
                  Next: Date and Time
                </button>
              </div>
            </div>
          )}

          {step === "datetime" && (
            <div className="bk-step-body">
              <div className="bk-step-title">Appointment Schedule</div>
              <div className="bk-fields">
                <div className="bk-field">
                  <label className="bk-label">Date <span className="bk-req">*</span></label>
                  <input className="bk-input" type="date" min={today} value={form.scheduledDate}
                    onChange={e => set("scheduledDate", e.target.value)} />
                </div>
                <div className="bk-field">
                  <label className="bk-label">Time <span className="bk-req">*</span></label>
                  <input className="bk-input" type="time" value={form.scheduledTime}
                    onChange={e => set("scheduledTime", e.target.value)} />
                </div>
              </div>
              <div className="bk-field bk-field--full" style={{padding:"0 0 12px"}}>
                <label className="bk-label">Duration <span className="bk-req">*</span></label>
                <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:4}}>
                  {durations.map((mins: number) => (
                    <button key={mins} type="button" onClick={() => set("duration", mins)}
                      style={{padding:"8px 16px",borderRadius:20,border:"1px solid",fontWeight:600,fontSize:"0.82rem",cursor:"pointer",fontFamily:"inherit",transition:"all .15s",
                        background:form.duration===mins?primaryColor:"transparent",
                        color:form.duration===mins?"#fff":"var(--subtle,#8b949e)",
                        borderColor:form.duration===mins?primaryColor:"var(--border)"}}>
                      {mins<60?`${mins}m`:mins===60?"1h":mins===90?"1h 30m":`${mins/60}h`}
                    </button>
                  ))}
                </div>
              </div>
              {conflictReason && form.scheduledDate && form.scheduledTime && (
                <div className="bk-field bk-field--full">
                  <div className="bk-conflict-warning">⚠️ {conflictReason}. Please choose a different time.</div>
                </div>
              )}
              {form.hostStaffId && !conflictReason && form.scheduledDate && form.scheduledTime && (
                <div className="bk-field bk-field--full">
                  <div className="bk-avail-ok">✓ {selectedHost?.name ?? "This person"} appears available at this time</div>
                </div>
              )}
              <div className="bk-field bk-field--full">
                <label className="bk-label">Additional notes</label>
                <textarea className="bk-input bk-textarea" rows={3}
                  placeholder="Anything we should know before your visit..."
                  value={form.notes} onChange={e => set("notes", e.target.value)} />
              </div>
              <div className="bk-card-footer">
                <button className="bk-back-btn" onClick={() => setStep("details")}>Back</button>
                <button className="bk-next-btn" disabled={!canNext2} onClick={() => setStep("review")}>Review booking</button>
              </div>
            </div>
          )}

          {step === "review" && (
            <div className="bk-step-body">
              <div className="bk-step-title">Review your booking</div>
              <div className="bk-review-grid">
                {[
                  { label:"Name",    value:form.visitorName },
                  { label:"Email",   value:form.visitorEmail   || "-" },
                  { label:"Phone",   value:form.visitorPhone   || "-" },
                  ...(form.visitorPhone ? [{ label:"WhatsApp appointment updates", value:form.whatsappOptIn ? "Yes" : "No" }] : []),
                  { label:"Company", value:form.visitorCompany || "-" },
                  { label:"Purpose", value:form.purpose        || "-" },
                  { label:"Host",    value:selectedHost?.name  || "-" },
                  { label:"Date",    value:form.scheduledDate ? new Date(form.scheduledDate).toLocaleDateString([],{weekday:"long",year:"numeric",month:"long",day:"numeric"}) : "-" },
                  { label:"Time",    value:form.scheduledTime ? new Date("2000-01-01T"+form.scheduledTime).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}) : "-" },
                  { label:"Duration",value:form.duration<60?`${form.duration}m`:form.duration===60?"1h":form.duration===90?"1h 30m":`${form.duration/60}h` },
                  { label:"Notes",   value:form.notes || "-" },
                ].map(({ label, value }) => (
                  <div key={label} className="bk-review-row">
                    <span className="bk-review-label">{label}</span>
                    <span className="bk-review-value">{value}</span>
                  </div>
                ))}
              </div>
              {error && <div className="bk-error">{error}</div>}
              <div className="bk-card-footer">
                <button className="bk-back-btn" onClick={() => setStep("datetime")}>Back</button>
                <button className="bk-submit-btn" disabled={submitting || !!conflictReason} onClick={handleSubmit}>
                  {submitting ? "Submitting..." : "Confirm booking"}
                </button>
              </div>
            </div>
          )}
        </div>

        <p className="bk-footer-note">
          {orgConfig?.rules?.approvalRequired
            ? "Your booking will be reviewed by the team. You will receive a confirmation once accepted."
            : "Your booking is confirmed instantly. You will receive a confirmation shortly."}
        </p>
      </div>
      <div style={{textAlign:"center",padding:"12px 24px",fontSize:"12px",fontWeight:600,color:primaryColor,letterSpacing:"0.04em",opacity:0.85}}>
        © {new Date().getFullYear()} {orgName} · Powered by Porta
      </div>
    </div>
  );
}





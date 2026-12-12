// 1. 提交表单成功后（handleSubmit 里拿到 data = await res.json() 后）：
if (data.bookingCode) {
  setSubmittedCode(data.bookingCode)
  try {
    window.localStorage.setItem(
      `haird_booking_${stylistId}`,
      JSON.stringify({ phone: contact.phone, code: data.bookingCode })
    )
  } catch {}
}

// 2. 页面上展示预约码卡片（纯网页闭环，引导截图/复制保存）：
{submittedCode && (
  <div style={{ marginTop: 16, padding: 14, borderRadius: 10, background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
    <div style={{ fontSize: 13, fontWeight: 700, color: '#166534' }}>
      ✅ Booking request sent! Your booking code:
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
      <span style={{ fontSize: 20, fontWeight: 800, letterSpacing: 2, fontFamily: 'monospace', color: '#111' }}>
        {submittedCode}
      </span>
      <button
        type="button"
        onClick={() => navigator.clipboard?.writeText(submittedCode)}
        style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #86efac', background: '#fff', fontSize: 12, cursor: 'pointer' }}
      >
        Copy
      </button>
    </div>
    <p style={{ fontSize: 12, color: '#15803d', margin: '8px 0 0', lineHeight: 1.5 }}>
      No SMS is sent — please screenshot or save this code. You&apos;ll need it to cancel online.
    </p>
  </div>
)}

// 3. ManageBookingModal 内：打开弹窗时自动从 localStorage 预填 code/phone，并提供 bookingCode 输入框与忘码提示：
useEffect(() => {
  if (!open) return
  try {
    const raw = window.localStorage.getItem(`haird_booking_${stylistId}`)
    if (raw) {
      const saved = JSON.parse(raw)
      if (saved?.phone && !phone) setPhone(saved.phone)
      if (saved?.code && !bookingCode) setBookingCode(saved.code)
    }
  } catch {}
}, [open, stylistId])

// 取消请求体带上 bookingCode：
body: JSON.stringify({
  requestId,
  phone,
  bookingCode,
  reason: 'Rescheduled or requested time did not work',
})

// 忘码兜底提示（在查单结果或输入框下方）：
<p style={{ fontSize: 12, color: '#666', marginTop: 8, lineHeight: 1.5 }}>
  Forgot your booking code? You can still view your booking time above, or contact{' '}
  <strong>{salonInfo?.name || 'the salon'}</strong>
  {salonInfo?.phone ? ` at ${salonInfo.phone}` : ''} to cancel.
</p>

'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase-client'
import Link from 'next/link'

// Wraps a value in double quotes and escapes any quotes inside it, per the
// CSV spec — without this, a client name or note containing a comma or a
// quote character would silently corrupt the column alignment when opened
// in Excel/Sheets.
function csvCell(value) {
  const str = String(value ?? '')
  return `"${str.replace(/"/g, '""')}"`
}

export default function ClientsPage() {
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  // Inline edit state for an existing formula
  const [editingFormulaId, setEditingFormulaId] = useState(null)
  const [editDraft, setEditDraft] = useState({ service_type: '', formula_text: '', notes: '' })
  const [savingFormulaId, setSavingFormulaId] = useState(null)

  // Inline add-new-formula state for a specific client
  const [addingForClientId, setAddingForClientId] = useState(null)
  const [newDraft, setNewDraft] = useState({ service_type: '', formula_text: '', notes: '' })
  const [addingSaving, setAddingSaving] = useState(false)

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setLoading(false); return }
      const { data: stylist } = await supabase.from('stylists').select('id').eq('auth_user_id', user.id).maybeSingle()
      if (!stylist) { setLoading(false); return }
      const { data } = await supabase
        .from('clients')
        .select('*, formulas(*)')
        .eq('stylist_id', stylist.id)
        .order('created_at', { ascending: false })
      setClients(data || [])
      setLoading(false)
    })()
  }, [])

  const handleExportCsv = () => {
    const header = ['Name', 'Phone Number', 'Cut & Color History']
    const rows = clients.map((c) => [
      csvCell(c.name || ''),
      csvCell(c.phone_number || ''),
      csvCell(c.formulas?.map((f) => f.formula_text).join(' | ') || ''),
    ])
    const csvContent = '\uFEFF' + [header, ...rows].map((row) => row.join(',')).join('\r\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `clients-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const startEditFormula = (f) => {
    setEditingFormulaId(f.id)
    setEditDraft({
      service_type: f.service_type || '',
      formula_text: f.formula_text || '',
      notes: f.notes || '',
    })
  }

  const saveEditFormula = async (clientId, formulaId) => {
    if (!editDraft.formula_text.trim() && !editDraft.notes.trim()) {
      alert('Details or notes cannot both be empty.')
      return
    }
    setSavingFormulaId(formulaId)
    const patch = {
      service_type: editDraft.service_type.trim(),
      formula_text: editDraft.formula_text.trim(),
      notes: editDraft.notes.trim(),
    }
    const { error } = await supabase.from('formulas').update(patch).eq('id', formulaId)
    setSavingFormulaId(null)
    if (error) {
      alert('Update failed: ' + error.message)
      return
    }
    setClients((prev) =>
      prev.map((c) =>
        c.id === clientId
          ? { ...c, formulas: (c.formulas || []).map((f) => (f.id === formulaId ? { ...f, ...patch } : f)) }
          : c
      )
    )
    setEditingFormulaId(null)
  }

  const saveNewFormula = async (clientId) => {
    if (!newDraft.formula_text.trim() && !newDraft.notes.trim()) {
      alert('Please enter the details or notes.')
      return
    }
    setAddingSaving(true)
    const payload = {
      client_id: clientId,
      service_type: newDraft.service_type.trim(),
      formula_text: newDraft.formula_text.trim(),
      notes: newDraft.notes.trim(),
    }
    const { data, error } = await supabase.from('formulas').insert(payload).select('*').single()
    setAddingSaving(false)
    if (error) {
      alert('Save failed: ' + error.message)
      return
    }
    setClients((prev) =>
      prev.map((c) =>
        c.id === clientId ? { ...c, formulas: [data, ...(c.formulas || [])] } : c
      )
    )
    setAddingForClientId(null)
    setNewDraft({ service_type: '', formula_text: '', notes: '' })
  }

  const visibleClients = clients.filter((c) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.phone_number || '').toLowerCase().includes(q)
    )
  })

  return (
    <div style={{ padding: 32, maxWidth: 740, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <Link href="/" style={{ fontSize: 14, color: '#666', textDecoration: 'none' }}>
          &larr; Back to Home
        </Link>
        <Link href="/record" style={{ fontSize: 14, color: '#111', fontWeight: 600, textDecoration: 'none' }}>
          + Record / Add Note &rarr;
        </Link>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <h1 style={{ margin: 0 }}>Client List</h1>
        <button
          onClick={handleExportCsv}
          disabled={loading || clients.length === 0}
          style={{
            padding: '8px 16px', borderRadius: 6, border: '1px solid #ddd', background: 'white',
            fontSize: 13, fontWeight: 600, cursor: loading || clients.length === 0 ? 'not-allowed' : 'pointer',
            opacity: loading || clients.length === 0 ? 0.5 : 1,
          }}
        >
          ⬇ Export CSV
        </button>
      </div>

      {!loading && clients.length > 0 && (
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search client by name or phone..."
          style={{
            width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd',
            fontSize: 14, marginBottom: 14, boxSizing: 'border-box',
          }}
        />
      )}

      {loading && <p style={{ color: '#888' }}>Loading...</p>}
      {!loading && clients.length === 0 && <p style={{ color: '#888' }}>No clients yet.</p>}

      {visibleClients.map((c) => {
        const sortedFormulas = [...(c.formulas || [])].sort(
          (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
        )
        return (
          <div key={c.id} style={{ border: '1px solid #e2e2e2', background: '#fff', padding: 16, marginTop: 12, borderRadius: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div>
                <strong style={{ fontSize: 16 }}>{c.name || c.phone_number}</strong>
                {c.name && c.phone_number && (
                  <div style={{ fontSize: 13, color: '#888', marginTop: 2 }}>{c.phone_number}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setAddingForClientId(addingForClientId === c.id ? null : c.id)
                  setNewDraft({ service_type: '', formula_text: '', notes: '' })
                }}
                style={{
                  padding: '5px 10px', borderRadius: 6, border: '1px solid #ddd', background: '#fafafa',
                  fontSize: 12, fontWeight: 600, cursor: 'pointer',
                }}
              >
                {addingForClientId === c.id ? 'Cancel' : '+ Add Note'}
              </button>
            </div>

            {addingForClientId === c.id && (
              <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
                <input
                  type="text"
                  placeholder="Service type (e.g. Root Touch-up)"
                  value={newDraft.service_type}
                  onChange={(e) => setNewDraft({ ...newDraft, service_type: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid #ddd', fontSize: 13, marginBottom: 8, boxSizing: 'border-box' }}
                />
                <textarea
                  rows={2}
                  placeholder="Details (e.g. skin fade #1 sides #3 top, or 30g 6/77 + 30g 20 Vol, 30 min)"
                  value={newDraft.formula_text}
                  onChange={(e) => setNewDraft({ ...newDraft, formula_text: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid #ddd', fontSize: 13, marginBottom: 8, boxSizing: 'border-box' }}
                />
                <input
                  type="text"
                  placeholder="Notes (optional)"
                  value={newDraft.notes}
                  onChange={(e) => setNewDraft({ ...newDraft, notes: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid #ddd', fontSize: 13, marginBottom: 8, boxSizing: 'border-box' }}
                />
                <button
                  type="button"
                  disabled={addingSaving}
                  onClick={() => saveNewFormula(c.id)}
                  style={{
                    padding: '7px 14px', borderRadius: 6, border: 'none', background: '#111', color: '#fff',
                    fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
                  }}
                >
                  {addingSaving ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            )}

            <div style={{ marginTop: 10 }}>
              {sortedFormulas.length === 0 ? (
                <div style={{ fontSize: 13.5, color: '#888' }}>Cut & color history: None yet</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {sortedFormulas.map((f) => (
                    <div key={f.id} style={{ padding: '10px 12px', borderRadius: 8, background: '#fafafa', border: '1px solid #eee' }}>
                      {editingFormulaId === f.id ? (
                        <div>
                          <input
                            type="text"
                            placeholder="Service type"
                            value={editDraft.service_type}
                            onChange={(e) => setEditDraft({ ...editDraft, service_type: e.target.value })}
                            style={{ width: '100%', padding: '7px 9px', borderRadius: 6, border: '1px solid #ddd', fontSize: 13, marginBottom: 6, boxSizing: 'border-box' }}
                          />
                          <textarea
                            rows={2}
                            placeholder="Details"
                            value={editDraft.formula_text}
                            onChange={(e) => setEditDraft({ ...editDraft, formula_text: e.target.value })}
                            style={{ width: '100%', padding: '7px 9px', borderRadius: 6, border: '1px solid #ddd', fontSize: 13, marginBottom: 6, boxSizing: 'border-box' }}
                          />
                          <input
                            type="text"
                            placeholder="Notes"
                            value={editDraft.notes}
                            onChange={(e) => setEditDraft({ ...editDraft, notes: e.target.value })}
                            style={{ width: '100%', padding: '7px 9px', borderRadius: 6, border: '1px solid #ddd', fontSize: 13, marginBottom: 8, boxSizing: 'border-box' }}
                          />
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              type="button"
                              disabled={savingFormulaId === f.id}
                              onClick={() => saveEditFormula(c.id, f.id)}
                              style={{ padding: '6px 12px', borderRadius: 6, border: 'none', background: '#111', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                            >
                              {savingFormulaId === f.id ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingFormulaId(null)}
                              style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid #ddd', background: '#fff', fontSize: 12, cursor: 'pointer' }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                          <div style={{ fontSize: 13.5, color: '#333', lineHeight: 1.5 }}>
                            {f.service_type && (
                              <span style={{ fontWeight: 600, marginRight: 6 }}>[{f.service_type}]</span>
                            )}
                            <span>{f.formula_text || '(No formula text)'}</span>
                            {f.notes && (
                              <div style={{ fontSize: 12.5, color: '#666', marginTop: 2 }}>Notes: {f.notes}</div>
                            )}
                            {f.created_at && (
                              <div style={{ fontSize: 11.5, color: '#999', marginTop: 3 }}>
                                {new Date(f.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => startEditFormula(f)}
                            style={{
                              padding: '4px 9px', borderRadius: 6, border: '1px solid #ddd', background: '#fff',
                              fontSize: 12, color: '#333', cursor: 'pointer', flexShrink: 0,
                            }}
                          >
                            Edit
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

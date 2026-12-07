// Menu Items page: add a new item, and switch items ON / OFF (OFF hides the
// item from all customers). Adding uses the same server call as the admin
// website's Food Items → Add item; the list is the same as the top-bar sheet.
import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Plus, X } from 'lucide-react';
import PageHeader from '../components/mobile/PageHeader';
import BottomSheet from '../components/mobile/BottomSheet';
import { ItemList, itemsError } from '../components/mobile/StaffControls';
import { apiService } from '../services/api/apiService';
import { useUi } from '../context/DataContext';

const BLANK = { name: '', category: '', price: '', deliveryPrice: '', parcelCharge: '', prepTime: '15', description: '', isVeg: true, isAvailable: true };

const addError = (e) => (e.status === 403 ? 'Your login cannot add menu items. Ask an Admin or Super Admin.' : itemsError(e));
const editError = (e) => (e.status === 403 ? 'Your login cannot edit menu items. Ask an Admin or Super Admin.' : itemsError(e));

const str = (v) => (v === undefined || v === null ? '' : String(v));
const fromItem = (i) => ({
  name: str(i.name), category: str(i.category), price: str(i.price), deliveryPrice: str(i.deliveryPrice),
  parcelCharge: i.parcelCharge ? String(i.parcelCharge) : '', prepTime: str(i.prepTime ?? 15),
  description: str(i.description), isVeg: i.isVeg !== false, isAvailable: i.isAvailable !== false,
});

// item = full menu item to edit; without it the form adds a new item.
export function MenuItemForm({ categories, item, onSaved, onCancel }) {
  const { toast } = useUi();
  const editing = !!item;
  const [f, setF] = useState(() => (item ? fromItem(item) : { ...BLANK, category: categories[0]?.slug || '' }));
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  useEffect(() => {
    if (!photo) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const price = Number(f.price);
  const dPrice = f.deliveryPrice === '' ? null : Number(f.deliveryPrice);
  const prep = Number(f.prepTime);
  const parcel = f.parcelCharge === '' ? 0 : Number(f.parcelCharge);
  const ok = {
    name: f.name.trim().length >= 2,
    category: !!f.category,
    price: f.price !== '' && Number.isFinite(price) && price >= 0,
    deliveryPrice: dPrice === null || (Number.isFinite(dPrice) && dPrice >= 0),
    parcelCharge: Number.isFinite(parcel) && parcel >= 0,
    prepTime: Number.isFinite(prep) && prep >= 1 && prep <= 180,
  };
  const valid = Object.values(ok).every(Boolean);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const money = (k) => (e) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, '') });

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (!valid || saving) return;
    setSaving(true);
    setError('');
    const fields = {
      name: f.name.trim(),
      description: f.description.trim(),
      category: f.category,
      subcategory: item?.subcategory || '',
      price,
      deliveryPrice: dPrice,
      parcelCharge: parcel,
      prepTime: prep,
      isVeg: f.isVeg,
      isAvailable: f.isAvailable,
      isBestseller: !!item?.isBestseller,
    };
    const done = editing ? 'saved' : 'added';
    try {
      const saved = editing
        ? await apiService.actions.updateMenuItem(item._id || item.id, fields, photo)
        : await apiService.actions.createMenuItem(fields, photo);
      // Parcel amount is per product. A server without the field drops it silently.
      if (parcel > 0 && saved && saved.parcelCharge === undefined) {
        toast(`${fields.name} ${done}, but the server did not save the parcel amount. It needs the KLG server update.`, 'danger');
      } else {
        toast(`${fields.name} ${done}`, 'success');
      }
      onSaved();
    } catch (err) {
      setError(editing ? editError(err) : addError(err));
      setSaving(false);
    }
  };

  return (
    <form className="form" onSubmit={submit}>
      <div className="photo-pick">
        {preview ? (
          <div className="photo-preview">
            <img src={preview} alt="Item photo" />
            <button type="button" className="icon-btn" onClick={() => setPhoto(null)} aria-label="Remove photo"><X size={16} /></button>
          </div>
        ) : item?.imageUrl ? (
          <div className="photo-preview">
            <img src={item.imageUrl} alt="Item photo" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>Change photo</button>
          </div>
        ) : (
          <button type="button" className="photo-empty" onClick={() => fileRef.current?.click()}>
            <ImagePlus size={22} /><span>Add photo (optional)</span>
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden aria-label="Item photo" onChange={(e) => { setPhoto(e.target.files?.[0] || null); e.target.value = ''; }} />
      </div>

      <label className="field"><span>Item name</span>
        <input value={f.name} onChange={set('name')} placeholder="e.g. Masala Dosa" autoComplete="off" />
        {touched && !ok.name && <em className="err">Enter the item name</em>}
      </label>
      <label className="field"><span>Category</span>
        <select className="select" value={f.category} onChange={set('category')} aria-label="Item category">
          {categories.length === 0 && <option value="">No categories</option>}
          {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        {touched && !ok.category && <em className="err">Pick a category</em>}
      </label>
      <div className="field-row">
        <label className="field"><span>Price</span>
          <div className="prefix-input"><b>₹</b><input value={f.price} onChange={money('price')} inputMode="decimal" placeholder="0" aria-label="Price" /></div>
          {touched && !ok.price && <em className="err">Enter the price</em>}
        </label>
        <label className="field"><span>Delivery price</span>
          <div className="prefix-input"><b>₹</b><input value={f.deliveryPrice} onChange={money('deliveryPrice')} inputMode="decimal" placeholder="Optional" aria-label="Delivery price" /></div>
          {touched && !ok.deliveryPrice && <em className="err">Enter a valid price</em>}
        </label>
      </div>
      <div className="field-row">
        <label className="field"><span>Parcel amount</span>
          <div className="prefix-input"><b>₹</b><input value={f.parcelCharge} onChange={money('parcelCharge')} inputMode="decimal" placeholder="0" aria-label="Parcel amount" /></div>
          {touched && !ok.parcelCharge && <em className="err">Enter a valid amount</em>}
        </label>
        <label className="field"><span>Prep time (min)</span>
          <input value={f.prepTime} onChange={(e) => setF({ ...f, prepTime: e.target.value.replace(/\D/g, '').slice(0, 3) })} inputMode="numeric" aria-label="Preparation time" />
          {touched && !ok.prepTime && <em className="err">1 to 180 minutes</em>}
        </label>
      </div>
      <label className="field"><span>Description (optional)</span>
        <textarea className="textarea" rows={2} value={f.description} onChange={set('description')} placeholder="Short line customers see" />
      </label>
      <label className="switch row">
        <input type="checkbox" checked={f.isVeg} onChange={set('isVeg')} />
        <span className="switch-track" />
        <span className="switch-text">Vegetarian</span>
      </label>
      <label className="switch row">
        <input type="checkbox" checked={f.isAvailable} onChange={set('isAvailable')} />
        <span className="switch-track" />
        <span className="switch-text">Show to customers now (ON)</span>
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {editing ? (saving ? 'Saving…' : 'Save changes') : (saving ? 'Adding…' : 'Add item')}
        </button>
      </div>
    </form>
  );
}

export default function MenuItems() {
  const [adding, setAdding] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [categories, setCategories] = useState([]);
  // editing: null | { name, item?: full item, error?: string }
  const [editing, setEditing] = useState(null);

  const startEdit = async (row) => {
    setEditing({ name: row.name });
    try {
      const item = await apiService.actions.menuItemDetails(row.id);
      setEditing((e) => (e && e.name === row.name ? { name: row.name, item } : e));
    } catch (err) {
      setEditing((e) => (e && e.name === row.name ? { name: row.name, error: editError(err) } : e));
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Menu Items"
        actions={<button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={16} /> Add item</button>}
      />
      <div className="card menu-items-card">
        <ItemList reloadKey={reloadKey} onLoad={(d) => setCategories(d.categories || [])} onEdit={startEdit} />
      </div>

      <BottomSheet open={!!editing} onClose={() => setEditing(null)} title={editing ? `Edit ${editing.name}` : 'Edit item'} tall>
        {editing && !editing.item && !editing.error && <p className="muted small edit-loading">Loading item…</p>}
        {editing?.error && <p className="err" role="alert">{editing.error}</p>}
        {editing?.item && (
          <MenuItemForm
            key={editing.item._id || editing.item.id}
            categories={categories}
            item={editing.item}
            onCancel={() => setEditing(null)}
            onSaved={() => { setEditing(null); setReloadKey((k) => k + 1); }}
          />
        )}
      </BottomSheet>

      <BottomSheet open={adding} onClose={() => setAdding(false)} title="Add menu item" tall>
        {adding && (
          <MenuItemForm
            categories={categories}
            onCancel={() => setAdding(false)}
            onSaved={() => { setAdding(false); setReloadKey((k) => k + 1); }}
          />
        )}
      </BottomSheet>
    </div>
  );
}

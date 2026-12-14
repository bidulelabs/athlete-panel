'use client';

import {
  nutritionAmountMaximums,
  type NutritionPerHour,
  type NutritionProduct,
  type NutritionProfile,
} from '@athlete-panel/contracts';
import {
  AddButton,
  Alert,
  Button,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  Modal,
  NativeSelect,
  numeric,
  requestId,
  SubmitButton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  useAction,
  useConfirm,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { Check, Edit3, Trash2, UtensilsCrossed } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { mutate } from '../training/public/client';
import './nutrition.css';
import { ToleranceBadge, toleranceLabels } from './tolerance-badge';

const emptyNutrition: NutritionProfile = {
  products: [],
  carryCapacityMillilitres: null,
  preferences: '',
};
const kindLabels = { gel: 'Gel', drink: 'Drink', food: 'Food', other: 'Other' };
const sourceLabels = { label: 'label', estimate: 'your estimate' };
const amountFields = [
  ['carbohydrateGrams', 'Carbs', 'g'],
  ['fluidMillilitres', 'Fluid', 'ml'],
  ['sodiumMilligrams', 'Sodium', 'mg'],
  ['caffeineMilligrams', 'Caffeine', 'mg'],
] as const;

const perHourFields = [
  ['carbohydrateGrams', 'Carbohydrate', 'g'],
  ['fluidMillilitres', 'Fluid', 'ml'],
  ['sodiumMilligrams', 'Sodium', 'mg'],
] as const;

const amountText = (value: number | null, unit: string) =>
  value === null ? 'unknown' : `${value} ${unit}`;

function ProductDialog({
  product,
  busy,
  error,
  onSave,
  onClose,
}: {
  product?: NutritionProduct;
  busy: boolean;
  error: ReturnType<typeof useAction>['error'];
  onSave: (product: NutritionProduct) => void;
  onClose: () => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({
      id: product?.id ?? requestId(),
      name: String(form.get('name')),
      kind: String(form.get('kind')) as NutritionProduct['kind'],
      carbohydrateGrams: numeric(form.get('carbohydrateGrams')),
      fluidMillilitres: numeric(form.get('fluidMillilitres')),
      sodiumMilligrams: numeric(form.get('sodiumMilligrams')),
      caffeineMilligrams: numeric(form.get('caffeineMilligrams')),
      source: String(form.get('source')) as NutritionProduct['source'],
      tolerance: String(form.get('tolerance')) as NutritionProduct['tolerance'],
    });
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={product ? 'Edit product' : 'Add product'}
      description="Values per serving. Leave a value blank when you do not know it."
    >
      <form className="dialog-body" onSubmit={submit}>
        <Field label="Name">
          <Input
            autoFocus
            required
            name="name"
            maxLength={255}
            defaultValue={product?.name ?? ''}
            placeholder="e.g. Citrus gel"
          />
        </Field>
        <div className="form-grid">
          <Field label="Type">
            <NativeSelect name="kind" defaultValue={product?.kind ?? 'gel'}>
              {Object.entries(kindLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Values from">
            <NativeSelect name="source" defaultValue={product?.source ?? 'label'}>
              <option value="label">The label</option>
              <option value="estimate">Your estimate</option>
            </NativeSelect>
          </Field>
        </div>
        <div className="form-grid">
          {amountFields.map(([name, label, unit]) => (
            <Field key={name} label={`${label} · ${unit}`}>
              <Input
                type="number"
                min="0"
                max={nutritionAmountMaximums[name]}
                step="any"
                name={name}
                placeholder="Unknown"
                defaultValue={product?.[name] ?? ''}
              />
            </Field>
          ))}
        </div>
        <p className="muted-text amount-hint">Enter 0 if there is none.</p>
        <Field label="Your tolerance">
          <NativeSelect name="tolerance" defaultValue={product?.tolerance ?? 'untested'}>
            {Object.entries(toleranceLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <ErrorMessage error={error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton busy={busy}>{product ? 'Save product' : 'Add product'}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

function ProductTable({
  products,
  busy,
  onEdit,
  onRemove,
}: {
  products: NutritionProduct[];
  busy: boolean;
  onEdit: (product: NutritionProduct) => void;
  onRemove: (product: NutritionProduct) => void;
}) {
  return (
    <Table className="nutrition-products">
      <TableHeader>
        <TableRow>
          <TableHead>Product</TableHead>
          {amountFields.map(([name, label]) => (
            <TableHead key={name} className={`numeric ${name}`}>
              {label}
            </TableHead>
          ))}
          <TableHead>Your tolerance</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {products.map((product) => (
          <TableRow key={product.id}>
            <TableCell>
              <strong>{product.name}</strong>
              <div className="muted-text">
                {kindLabels[product.kind]} · {sourceLabels[product.source]}
                {!!product.caffeineMilligrams && (
                  <span className="caffeine-note"> · {product.caffeineMilligrams} mg caffeine</span>
                )}
              </div>
            </TableCell>
            {amountFields.map(([name, label, unit]) => (
              <TableCell key={name} className={`numeric ${name}`} data-label={label}>
                {amountText(product[name], unit)}
              </TableCell>
            ))}
            <TableCell>
              <ToleranceBadge tolerance={product.tolerance} />
            </TableCell>
            <TableCell>
              <div className="table-actions">
                <Button
                  variant="ghost"
                  size="icon"
                  className="icon-button"
                  aria-label={`Edit ${product.name}`}
                  onClick={() => onEdit(product)}
                >
                  <Edit3 size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="icon-button"
                  aria-label={`Remove ${product.name}`}
                  disabled={busy}
                  onClick={() => onRemove(product)}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const perHourFromForm = (form: FormData, prefix: string): NutritionPerHour | undefined => {
  const amounts = {
    carbohydrateGrams: numeric(form.get(`${prefix}-carbohydrateGrams`)),
    fluidMillilitres: numeric(form.get(`${prefix}-fluidMillilitres`)),
    sodiumMilligrams: numeric(form.get(`${prefix}-sodiumMilligrams`)),
  };
  return Object.values(amounts).some((amount) => amount !== null) ? amounts : undefined;
};

const samePerHour = (first?: NutritionPerHour, second?: NutritionPerHour) =>
  perHourFields.every(([name]) => (first?.[name] ?? null) === (second?.[name] ?? null));

function PerHourFields({
  prefix,
  title,
  description,
  values,
}: {
  prefix: string;
  title: string;
  description: string;
  values?: NutritionPerHour;
}) {
  return (
    <section className="profile-form-section" aria-labelledby={`${prefix}-per-hour-title`}>
      <h2 id={`${prefix}-per-hour-title`}>{title}</h2>
      <p>{description}</p>
      <div className="form-grid three">
        {perHourFields.map(([name, label, unit]) => (
          <Field key={name} label={`${label} · ${unit} per hour`}>
            <Input
              type="number"
              min="0"
              max={nutritionAmountMaximums[name]}
              step="any"
              name={`${prefix}-${name}`}
              placeholder="Unknown"
              defaultValue={values?.[name] ?? ''}
            />
          </Field>
        ))}
      </div>
    </section>
  );
}

const saveNutrition = (
  request: PluginPageProps['request'],
  nutrition: NutritionProfile,
  expectedRevision: number | null,
) => mutate(request, [{ action: 'profile.set', expectedRevision, values: { nutrition } }]);

function HourlyAmountsCapacityAndPreferencesForm({
  nutrition,
  revision,
  onDirty,
  request,
}: {
  nutrition: NutritionProfile;
  revision: number | null;
  onDirty: (dirty: boolean) => void;
  request: PluginPageProps['request'];
}) {
  const action = useAction();
  const [loadedNutrition, setLoadedNutrition] = useState(nutrition);
  const [formKey, setFormKey] = useState(0);
  const [saved, setSaved] = useState(false);
  const changedElsewhere =
    !action.busy &&
    (loadedNutrition.carryCapacityMillilitres !== nutrition.carryCapacityMillilitres ||
      loadedNutrition.preferences !== nutrition.preferences ||
      !samePerHour(loadedNutrition.usualPerHour, nutrition.usualPerHour) ||
      !samePerHour(loadedNutrition.goalPerHour, nutrition.goalPerHour));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const form = new FormData(event.currentTarget);
    const next = {
      ...nutrition,
      carryCapacityMillilitres: numeric(form.get('carryCapacityMillilitres')),
      preferences: String(form.get('preferences')),
      usualPerHour: perHourFromForm(form, 'usual'),
      goalPerHour: perHourFromForm(form, 'goal'),
    };
    await action.run(async () => {
      await saveNutrition(request, next, revision);
      setLoadedNutrition(next);
      onDirty(false);
      setSaved(true);
    });
  }
  return (
    <form
      key={formKey}
      onSubmit={submit}
      onChange={() => {
        onDirty(true);
        setSaved(false);
      }}
    >
      {changedElsewhere && (
        <Alert className="callout" role="status">
          <p>
            Your nutrition changed elsewhere. Your draft is preserved. Copy anything you want to
            keep before loading the saved version.
          </p>
          <Button
            variant="outline"
            type="button"
            className="button"
            disabled={action.busy}
            onClick={() => {
              setLoadedNutrition(nutrition);
              onDirty(false);
              setFormKey((key) => key + 1);
              setSaved(false);
              action.setError(null);
            }}
          >
            Load saved nutrition
          </Button>
        </Alert>
      )}
      <PerHourFields
        prefix="usual"
        title="What you take now"
        description="Your usual amounts per hour in a long session. Shared with an assistant only when you allow it for a race."
        values={loadedNutrition.usualPerHour}
      />
      <PerHourFields
        prefix="goal"
        title="What you aim for"
        description="The amounts per hour you want to reach in a race. Shared with an assistant only when you allow it for a race."
        values={loadedNutrition.goalPerHour}
      />
      <section className="profile-form-section">
        <h2>What you can carry</h2>
        <p>Used to check each leg between stations.</p>
        <Field label="Carry capacity · ml" hint="Bottles and flasks together.">
          <Input
            type="number"
            min="0"
            max="20000"
            step="1"
            name="carryCapacityMillilitres"
            placeholder="Unknown"
            defaultValue={loadedNutrition.carryCapacityMillilitres ?? ''}
          />
        </Field>
      </section>
      <section className="profile-form-section">
        <h2>Diet and preferences</h2>
        <p>Plain text. Shared with an assistant only when you allow it for a race.</p>
        <Textarea
          aria-label="Diet and preferences"
          name="preferences"
          rows={4}
          maxLength={2000}
          defaultValue={loadedNutrition.preferences}
          placeholder="e.g. Vegetarian. No lactose in the 3 hours before running."
        />
      </section>
      <ErrorMessage error={action.error} />
      {saved && (
        <div className="success-message" role="status">
          <Check size={15} />
          Nutrition settings saved.
        </div>
      )}
      <SubmitButton busy={action.busy}>Save nutrition settings</SubmitButton>
    </form>
  );
}

export function NutritionSettings({
  data,
  request,
  onOpenProfile,
  onDirty,
}: PluginPageProps & { onOpenProfile: () => void; onDirty: (dirty: boolean) => void }) {
  const confirm = useConfirm();
  const action = useAction();
  const [editing, setEditing] = useState<{ product?: NutritionProduct } | null>(null);
  const nutrition = data.profile?.nutrition ?? emptyNutrition;
  const revision = data.profile?.revision ?? null;
  const saveProducts = (products: NutritionProduct[], done?: () => void) =>
    void action.run(() => saveNutrition(request, { ...nutrition, products }, revision), done);
  const close = () => {
    action.setError(null);
    setEditing(null);
  };
  if (!data.profile)
    return (
      <EmptyState
        icon={<UtensilsCrossed size={25} />}
        title="Save your profile first"
        action={<Button onClick={onOpenProfile}>Open Profile & zones</Button>}
      >
        Nutrition is kept in your athlete profile. Save Profile & zones once, then come back.
      </EmptyState>
    );
  return (
    <div className="nutrition-settings">
      <section className="profile-form-section">
        <div className="nutrition-heading">
          <h2>Products you use</h2>
          <AddButton onClick={() => setEditing({})}>Add product</AddButton>
        </div>
        <p>Reused by every race. Values per serving, from the label or your own estimate.</p>
        {!editing && <ErrorMessage error={action.error} />}
        {nutrition.products.length ? (
          <ProductTable
            products={nutrition.products}
            busy={action.busy}
            onEdit={(product) => setEditing({ product })}
            onRemove={async (product) => {
              if (await confirm(`Remove ${product.name}?`, 'Remove'))
                saveProducts(nutrition.products.filter((other) => other.id !== product.id));
            }}
          />
        ) : (
          <EmptyState icon={<UtensilsCrossed size={25} />} title="No products yet">
            Add the gels, drinks and food you train and race with.
          </EmptyState>
        )}
      </section>
      <HourlyAmountsCapacityAndPreferencesForm
        nutrition={nutrition}
        revision={revision}
        onDirty={onDirty}
        request={request}
      />
      {editing && (
        <ProductDialog
          product={editing.product}
          busy={action.busy}
          error={action.error}
          onClose={close}
          onSave={(product) => {
            if (!editing.product) return saveProducts([...nutrition.products, product], close);
            if (!nutrition.products.some((other) => other.id === product.id))
              return action.setError('This product was removed elsewhere.');
            saveProducts(
              nutrition.products.map((other) => (other.id === product.id ? product : other)),
              close,
            );
          }}
        />
      )}
    </div>
  );
}

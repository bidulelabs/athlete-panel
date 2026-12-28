'use client';
import { useEffect, useState } from 'react';
import {
  comparisonSensorSchema,
  sensorNames,
  type ActivityComparisonGrant,
  type ActivityComparisonOption,
  type HistoryScope,
} from '@athlete-panel/contracts';
import { Button, Checkbox, useWorkspace } from '@athlete-panel/ui';

type Items = ActivityComparisonGrant['recordings'];
export function RecordingSelection({
  single,
  value,
  onChange,
  sensors,
  from,
  to,
}: Pick<HistoryScope, 'from' | 'to'> & {
  single: boolean;
  value: Items;
  onChange: (items: Items) => void;
  sensors: ActivityComparisonGrant['sensors'];
}) {
  const { request } = useWorkspace();
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ActivityComparisonOption[]>([]);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const all = value === 'all';
  useEffect(() => {
    if (all) return;
    let active = true;
    setFailed(false);
    setRows([]);
    setMore(false);
    void request('activity-records', 'activity-comparison-options', {
      page,
      ...(from && { from }),
      to,
    }).then(
      (r) => {
        if (active) {
          setRows(r.options);
          setMore(r.more);
        }
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [all, page, request, from, to]);
  return (
    <>
      <label className="checkbox-row">
        <Checkbox checked={all} onCheckedChange={(v) => onChange(v === true ? 'all' : [])} />
        All recordings in shared dates
      </label>
      {value !== 'all' && (
        <fieldset>
          <legend>
            Choose {single ? 1 : 2}–20 recordings · {value.length} selected
          </legend>
          {failed ? (
            <p role="alert">Could not load recordings. Reopen the selection to retry.</p>
          ) : (
            rows.map((r) => {
              const selected = value.find((item) => item.id === r.id);
              return (
                <div key={r.id}>
                  <label className="checkbox-row">
                    <Checkbox
                      checked={!!selected}
                      disabled={!selected && value.length >= 20}
                      onCheckedChange={(v) =>
                        onChange(
                          v === true
                            ? [...value, { id: r.id, sensors: [...comparisonSensorSchema.options] }]
                            : value.filter((item) => item.id !== r.id),
                        )
                      }
                    />
                    {r.title || r.sport} · {r.date}
                  </label>
                  {selected &&
                    sensors.map((key) => (
                      <label key={key} className="checkbox-row">
                        <Checkbox
                          checked={selected.sensors.includes(key)}
                          onCheckedChange={(v) =>
                            onChange(
                              value.map((item) =>
                                item !== selected
                                  ? item
                                  : {
                                      ...item,
                                      sensors:
                                        v === true
                                          ? [...item.sensors, key]
                                          : item.sensors.filter((k) => k !== key),
                                    },
                              ),
                            )
                          }
                        />
                        {sensorNames[key]} on {r.date}
                      </label>
                    ))}
                </div>
              );
            })
          )}
          <Button
            type="button"
            disabled={page === 1}
            variant="outline"
            onClick={() => setPage(page - 1)}
          >
            Previous recordings
          </Button>
          <Button
            type="button"
            disabled={!more}
            variant="outline"
            onClick={() => setPage(page + 1)}
          >
            Next recordings
          </Button>
        </fieldset>
      )}
    </>
  );
}

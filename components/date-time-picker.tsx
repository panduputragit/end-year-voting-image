"use client";

import { useState } from "react";
import { DayPicker } from "react-day-picker";
import { id as indonesian } from "date-fns/locale";
import "react-day-picker/style.css";

export default function DateTimePicker({ id, initialValue }: { id: string; initialValue: string }) {
  const [date, setDate] = useState(initialValue.slice(0, 10));
  const [time, setTime] = useState(initialValue.slice(11, 16) || "12:00");
  const selected = date ? new Date(`${date}T12:00:00`) : undefined;
  const [month, setMonth] = useState<Date | undefined>(selected);

  return (
    <div className="date-time-picker">
      <DayPicker
        mode="single"
        locale={indonesian}
        selected={selected}
        onSelect={(value) => setDate(value ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}` : "")}
        month={month}
        onMonthChange={(value) => setMonth(value)}
        aria-label="Pilih tanggal penutupan"
      />
      <div className="date-time-fields">
        <div><label htmlFor={id}>TANGGAL</label><input id={id} type="date" value={date} onChange={(event) => { setDate(event.target.value); if (event.target.value) setMonth(new Date(`${event.target.value}T12:00:00`)); }} required /></div>
        <div><label htmlFor={`${id}-time`}>JAM</label><input id={`${id}-time`} type="time" value={time} onChange={(event) => setTime(event.target.value)} required /></div>
      </div>
      <input type="hidden" name="deadline" value={date && time ? `${date}T${time}` : ""} />
      <p>Waktu mengikuti zona waktu perangkat Anda.</p>
    </div>
  );
}

import { useState } from 'react';
import { Platform, TextInput, TouchableOpacity, Text, View } from 'react-native';
import type { ComponentType } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../lib/theme';
import { paletteFor } from '../lib/ui/screen-theme';

let DateTimePicker: ComponentType<Record<string, unknown>> | null = null;
try {
  // The native module is not available in Vitest's node environment; the
  // require is wrapped in try/catch so the test harness never blows up.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  DateTimePicker = require('@react-native-community/datetimepicker').default;
} catch {
  DateTimePicker = null;
}

export type DateFieldProps = {
  value: string;
  onChange: (iso: string) => void;
  label: string;
  accessibilityLabel: string;
  maximumDate?: Date;
  minimumDate?: Date;
};

function parseISODate(iso: string): Date {
  // Accepts YYYY-MM-DD or a full ISO string; falls back to "now".
  if (!iso) return new Date();
  if (iso.length === 10) {
    const [y, m, d] = iso.split('-').map((n) => parseInt(n, 10));
    if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
      return new Date(y, m - 1, d);
    }
  }
  const t = new Date(iso);
  return isNaN(t.getTime()) ? new Date() : t;
}

function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function DateField({
  value,
  onChange,
  label,
  accessibilityLabel,
  maximumDate,
  minimumDate,
}: DateFieldProps) {
  const [showPicker, setShowPicker] = useState(false);
  const [focused, setFocused] = useState(false);
  const p = paletteFor(useTheme().mode);
  const labelStyle = {
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
    fontSize: 12,
    fontWeight: '500' as const,
    color: p.quiet,
    marginBottom: 6,
  };
  const fieldStyle = {
    backgroundColor: p.input,
    borderColor: p.ruleStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: p.ink,
  };

  const handleNativeChange = (_event: unknown, date?: Date) => {
    setShowPicker(false);
    if (date) onChange(toISODate(date));
  };

  if (DateTimePicker) {
    return (
      <View>
        <Text style={labelStyle} accessibilityRole="text">{label}</Text>
        <TouchableOpacity
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          onPress={() => setShowPicker(true)}
          style={{ ...fieldStyle, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
        >
          <Text style={{ fontSize: 16, color: value ? p.ink : p.quiet }}>{value || 'YYYY-MM-DD'}</Text>
          <Ionicons name="calendar-outline" size={18} color={p.quiet} />
        </TouchableOpacity>
        {showPicker && Platform.OS === 'ios' && (
          <TouchableOpacity
            onPress={() => setShowPicker(false)}
            accessibilityLabel="Done choosing the date"
            accessibilityRole="button"
            style={{ alignSelf: 'flex-end', minHeight: 36, justifyContent: 'center' }}
          >
            <Text style={{ fontFamily: '"Inter", -apple-system, sans-serif', fontSize: 13, color: p.accentText }}>Done</Text>
          </TouchableOpacity>
        )}
        {showPicker && (
          <DateTimePicker
            value={parseISODate(value)}
            mode="date"
            display={Platform.OS === 'ios' ? 'inline' : 'default'}
            maximumDate={maximumDate}
            minimumDate={minimumDate}
            onChange={handleNativeChange}
          />
        )}
      </View>
    );
  }

  return (
    <View>
      <Text style={labelStyle} accessibilityRole="text">{label}</Text>
      <TextInput
        style={fieldStyle}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={p.quiet}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChangeText={onChange}
        accessibilityLabel={accessibilityLabel}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
      />
      {focused && value && !/^\d{4}-\d{2}-\d{2}$/.test(value) && (
        <Text style={{ fontSize: 12, marginTop: 4, color: p.warning }} accessibilityRole="text">
          Use YYYY-MM-DD
        </Text>
      )}
    </View>
  );
}

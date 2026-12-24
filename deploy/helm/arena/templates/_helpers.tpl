{{- define "arena.selectorLabels" -}}
app.kubernetes.io/name: arena
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "arena.labels" -}}
{{ include "arena.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

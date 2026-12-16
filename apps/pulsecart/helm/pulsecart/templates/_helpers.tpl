{{/*
Return the chart name, truncated to a DNS-safe length.
*/}}
{{- define "pulsecart.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Return a stable resource name for this release.
*/}}
{{- define "pulsecart.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name (include "pulsecart.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{/*
Common labels for PulseCart resources.
*/}}
{{- define "pulsecart.labels" -}}
app.kubernetes.io/name: {{ include "pulsecart.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{/*
Selector labels shared by the Deployment, Service, and ServiceMonitor.
*/}}
{{- define "pulsecart.selectorLabels" -}}
app.kubernetes.io/name: {{ include "pulsecart.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

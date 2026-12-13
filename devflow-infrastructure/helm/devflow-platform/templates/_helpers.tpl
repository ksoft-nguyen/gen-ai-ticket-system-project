{{- define "devflow.imageCheck" -}}
{{- if not .image -}}
{{- fail "An image is required for every enabled component" -}}
{{- end -}}
{{- if and (ne .root.Values.deploymentMode "local") (not (regexMatch "@sha256:[a-f0-9]{64}$" .image)) -}}
{{- fail "Shared deployments require an immutable sha256 image digest; mutable images are allowed only in deploymentMode=local" -}}
{{- end -}}
{{- end -}}
{{- define "devflow.labels" -}}
app.kubernetes.io/part-of: devflow
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

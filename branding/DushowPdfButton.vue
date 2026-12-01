<template>
  <div class="flex flex-col gap-2">
    <input
      ref="fileInput"
      type="file"
      accept="application/pdf,.pdf"
      class="hidden"
      @change="onFileChosen"
    />
    <template v-for="modelId in modelIds" :key="modelId">
      <ViewerControlsButtonToggle
        v-if="hasPdf[modelId]"
        v-tippy="`Télécharger le PDF${modelIds.length > 1 ? ' (' + modelId + ')' : ''}`"
        :icon="FileDown"
        secondary
        @click="openPdf(modelId)"
      />
      <ViewerControlsButtonToggle
        v-if="canUpload"
        v-tippy="uploadTooltip(modelId)"
        :icon="uploading === modelId ? Loader : Upload"
        secondary
        @click="chooseFile(modelId)"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { FileDown, Upload, Loader } from 'lucide-vue-next'
import {
  useInjectedViewerLoadedResources,
  useInjectedViewerState
} from '~~/lib/viewer/composables/setup'
import { useAuthCookie } from '~/lib/auth/composables/auth'

// Dushow : téléchargement et envoi du PDF d'un modèle.
// Le PDF est stocké par le service pdf-service à /pdf/<projectId>/<modelId>.pdf
const PDF_BASE_URL = '/pdf'

const { projectId } = useInjectedViewerState()
const { resourceItems } = useInjectedViewerLoadedResources()
const authToken = useAuthCookie()

const fileInput = ref<HTMLInputElement | null>(null)
const hasPdf = ref<Record<string, boolean>>({})
const uploading = ref<string | null>(null)
const uploadTarget = ref<string | null>(null)

// L'envoi n'est proposé qu'aux utilisateurs connectés ; le serveur refuse ceux
// qui n'ont pas les droits d'écriture sur le projet.
const canUpload = computed(() => !!authToken.value)

const modelIds = computed(() => [
  ...new Set(
    resourceItems.value
      .map((i) => i.modelId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  )
])

const pdfUrl = (modelId: string) => `${PDF_BASE_URL}/${projectId.value}/${modelId}.pdf`

const refresh = async () => {
  const found: Record<string, boolean> = {}
  for (const modelId of modelIds.value) {
    try {
      const res = await fetch(pdfUrl(modelId), { method: 'HEAD', cache: 'no-store' })
      found[modelId] =
        res.ok && (res.headers.get('content-type') || '').includes('pdf')
    } catch {
      found[modelId] = false
    }
  }
  hasPdf.value = found
}

watch([projectId, modelIds], refresh, { immediate: true })

const uploadTooltip = (modelId: string) => {
  const suffix = modelIds.value.length > 1 ? ` (${modelId})` : ''
  return hasPdf.value[modelId]
    ? `Remplacer le PDF${suffix}`
    : `Envoyer un PDF pour ce modèle${suffix}`
}

const openPdf = (modelId: string) => {
  window.open(pdfUrl(modelId), '_blank')
}

const chooseFile = (modelId: string) => {
  if (uploading.value) return
  uploadTarget.value = modelId
  fileInput.value?.click()
}

const onFileChosen = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  const modelId = uploadTarget.value
  input.value = ''
  if (!file || !modelId) return

  if (hasPdf.value[modelId] && !window.confirm('Remplacer le PDF existant de ce modèle ?')) {
    return
  }

  uploading.value = modelId
  try {
    const res = await fetch(pdfUrl(modelId), {
      method: 'PUT',
      headers: { Authorization: `Bearer ${authToken.value}` },
      body: file
    })
    if (!res.ok) {
      const messages: Record<number, string> = {
        401: 'Connexion requise.',
        403: "Vous n'avez pas les droits d'écriture sur ce projet.",
        413: 'Fichier trop volumineux.',
        415: "Ce fichier n'est pas un PDF."
      }
      window.alert(messages[res.status] || `Échec de l'envoi (erreur ${res.status}).`)
      return
    }
    await refresh()
  } catch {
    window.alert("Échec de l'envoi : serveur injoignable.")
  } finally {
    uploading.value = null
  }
}
</script>

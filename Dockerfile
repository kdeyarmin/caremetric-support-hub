FROM node:24.24.0-alpine AS build
WORKDIR /app
ARG VITE_DEMO_MODE
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ARG VITE_HELP_BASE_URL
ARG VITE_PENNTRAIN_BASE_URL
ARG SUPPORT_HUB_ALLOW_DEMO_BUILD
ENV VITE_DEMO_MODE=${VITE_DEMO_MODE}
ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL}
ENV VITE_SUPABASE_PUBLISHABLE_KEY=${VITE_SUPABASE_PUBLISHABLE_KEY}
ENV VITE_HELP_BASE_URL=${VITE_HELP_BASE_URL}
ENV VITE_PENNTRAIN_BASE_URL=${VITE_PENNTRAIN_BASE_URL}
ENV SUPPORT_HUB_ALLOW_DEMO_BUILD=${SUPPORT_HUB_ALLOW_DEMO_BUILD}
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24.24.0-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
# The Creative Director stitches video frames with ffmpeg-static, whose binary its install script downloads (the build stage ran it;
# this stage installs without scripts), so the binary is copied across.
COPY --from=build /app/node_modules/ffmpeg-static/ffmpeg ./node_modules/ffmpeg-static/ffmpeg
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/scripts/mint-county-report-paths.mjs ./scripts/mint-county-report-paths.mjs
COPY --from=build /app/src/domain.ts /app/src/hubScope.ts ./src/
COPY --from=build /app/src/lib/backendContract.ts ./src/lib/backendContract.ts
COPY --from=build /app/src/lib/markdown.ts ./src/lib/markdown.ts
COPY --from=build /app/src/admin/configurationProtocol.ts /app/src/admin/tenantLifecycleProtocol.ts /app/src/admin/staffAccessProtocol.ts ./src/admin/
COPY --from=build /app/src/billing/billingProtocol.ts /app/src/billing/invitationProtocol.ts ./src/billing/
COPY --from=build /app/src/billing/billingMath.ts /app/src/billing/customerBillingProtocol.ts /app/src/billing/facilityAllocations.ts /app/src/billing/facilityEntitlements.ts /app/src/billing/planSize.ts ./src/billing/
COPY --from=build /app/src/self-service/protocol.ts ./src/self-service/protocol.ts
COPY --from=build /app/src/support/onboardingProtocol.ts /app/src/support/registrationProtocol.ts ./src/support/
COPY --from=build /app/supabase/functions/_shared ./supabase/functions/_shared
COPY --from=build /app/src/learning/receiptProtocol.ts /app/src/learning/receiptCoordinator.ts /app/src/learning/authoringProtocol.ts /app/src/learning/structureProtocol.ts /app/src/learning/creationProtocol.ts /app/src/learning/creditPolicyProtocol.ts /app/src/learning/distributionProtocol.ts /app/src/learning/packageProtocol.ts ./src/learning/
COPY --from=build /app/src/learning/providerPolicyProtocol.ts /app/src/learning/mediaProtocol.ts /app/src/learning/mediaImportProtocol.ts ./src/learning/
COPY --from=build /app/src/learning/catalogProtocol.ts ./src/learning/catalogProtocol.ts
COPY --from=build /app/src/imports/publicationImportPreview.ts /app/src/imports/publicationProtocol.ts /app/src/imports/governedLearningImport.ts ./src/imports/
COPY --from=build /app/src/imports/pennsyncLearningSource.ts /app/src/imports/pennsyncSourceFields.json ./src/imports/
COPY --from=build /app/src/imports/pennsyncCourseImport.ts /app/src/imports/pennsyncCourseReview.ts ./src/imports/
COPY --from=build /app/src/learning/assessmentDocument.ts ./src/learning/assessmentDocument.ts
COPY --from=build /app/src/learning/generationProtocol.ts ./src/learning/generationProtocol.ts
USER node
EXPOSE 8080
CMD ["node", "server/main.mjs"]

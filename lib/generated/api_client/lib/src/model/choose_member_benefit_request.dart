//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'choose_member_benefit_request.g.dart';

/// ChooseMemberBenefitRequest
///
/// Properties:
/// * [variantId]
/// * [termsVersion]
/// * [expectedRevision]
/// * [acceptTerms]
@BuiltValue()
abstract class ChooseMemberBenefitRequest implements Built<ChooseMemberBenefitRequest, ChooseMemberBenefitRequestBuilder> {
  @BuiltValueField(wireName: r'variantId')
  String get variantId;

  @BuiltValueField(wireName: r'termsVersion')
  String get termsVersion;

  @BuiltValueField(wireName: r'expectedRevision')
  int get expectedRevision;

  @BuiltValueField(wireName: r'acceptTerms')
  bool get acceptTerms;

  ChooseMemberBenefitRequest._();

  factory ChooseMemberBenefitRequest([void updates(ChooseMemberBenefitRequestBuilder b)]) = _$ChooseMemberBenefitRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ChooseMemberBenefitRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ChooseMemberBenefitRequest> get serializer => _$ChooseMemberBenefitRequestSerializer();
}

class _$ChooseMemberBenefitRequestSerializer implements PrimitiveSerializer<ChooseMemberBenefitRequest> {
  @override
  final Iterable<Type> types = const [ChooseMemberBenefitRequest, _$ChooseMemberBenefitRequest];

  @override
  final String wireName = r'ChooseMemberBenefitRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ChooseMemberBenefitRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'variantId';
    yield serializers.serialize(
      object.variantId,
      specifiedType: const FullType(String),
    );
    yield r'termsVersion';
    yield serializers.serialize(
      object.termsVersion,
      specifiedType: const FullType(String),
    );
    yield r'expectedRevision';
    yield serializers.serialize(
      object.expectedRevision,
      specifiedType: const FullType(int),
    );
    yield r'acceptTerms';
    yield serializers.serialize(
      object.acceptTerms,
      specifiedType: const FullType(bool),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ChooseMemberBenefitRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ChooseMemberBenefitRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'variantId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.variantId = valueDes;
          break;
        case r'termsVersion':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.termsVersion = valueDes;
          break;
        case r'expectedRevision':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.expectedRevision = valueDes;
          break;
        case r'acceptTerms':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.acceptTerms = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ChooseMemberBenefitRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ChooseMemberBenefitRequestBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
